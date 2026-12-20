import { Inject, Injectable } from '@nestjs/common';
import type {
  ArchiveMediaInput,
  Comment,
  CommentListQuery,
  CreateCommentInput,
  MediaTagSummary,
  TagMediaInput,
  CreateProjectInput,
  CreateUploadInput,
  Media,
  MediaDownload,
  MediaListQuery,
  MoveMediaInput,
  Project,
  ProjectListQuery,
  ProjectSummary,
  TimelineEntry,
  UpdateMediaInput,
  UpdateProjectInput,
  UploadSession,
} from '@fsm/contracts';
import {
  checkMediaUpload,
  MEDIA_CONTENT_TYPES,
  MEDIA_SNIFF_BYTES,
  mediaObjectKey,
  sniffMatchesDeclared,
  sniffMediaType,
  type MediaContentType,
} from '@fsm/domain';
import {
  and,
  asc,
  auditEvents,
  customers,
  desc,
  enqueueOutboxEvent,
  eq,
  inArray,
  isNotNull,
  isNull,
  jobs,
  jobVisits,
  lt,
  mediaAlbumItems,
  mediaAnnotationRevisions,
  mediaAssets,
  mediaComparisons,
  mediaAssetTags,
  mediaTags,
  mediaVariants,
  projectComments,
  projectLabels,
  ne,
  or,
  organizations,
  recordAuditEvent,
  serviceLocations,
  sql,
  users,
  newId,
  withTenant,
  workProjectLabels,
  workProjects,
  type DatabaseHandle,
  type MediaAsset,
  type ProjectComment,
  type SQL,
  type Transaction,
} from '@fsm/database';
import { ApiError, RequestValidationError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { eventEntry, timelineEventColumns } from '../../common/timeline.js';
import { APP_CONFIG, type AppConfig } from '../../config.js';
import { DATABASE } from '../../database/database.module.js';
import { noticeCollaboratorsOfTeamComment } from '../collaborators/comment-notices.js';
import { ObjectStorage, STORAGE } from '../../storage/storage.js';
import { likeEscape } from '../customers/customer-rules.js';
import { loadWatermarkProfile, watermarkedJpeg } from '../settings/watermark.js';
import { exportMarkup } from './export-markup.js';

const projectNotFound = () => new ApiError(404, 'project_not_found', 'Project not found.');
const mediaNotFound = () => new ApiError(404, 'media_not_found', 'Photo or file not found.');
const conflict = (what: string) =>
  new ApiError(
    409,
    'edit_conflict',
    `Someone else changed this ${what} while you were editing. Reload to see their changes.`,
  );
const archived = () =>
  new ApiError(409, 'project_archived', 'This project is archived. Restore it first.');
const commentNotFound = () => new ApiError(404, 'comment_not_found', 'Comment not found.');
const invalid = (path: string, code: string, message: string) =>
  new RequestValidationError([{ path, code, message }]);

/** Upload URLs live long enough for a large video on a slow connection. */
const UPLOAD_URL_SECONDS = 15 * 60;
/** Viewing URLs are short-lived; the page asks again when they expire. */
const VIEW_URL_SECONDS = 15 * 60;
/** Long enough to start the download, short enough that a copied link soon stops working. */
const DOWNLOAD_URL_SECONDS = 60;

const UPLOAD_PROBLEMS = {
  unsupported_type:
    'Upload photos (JPEG, PNG, WebP, HEIC), videos (MP4, MOV, WebM), PDFs or 3D scans (USDZ, OBJ, PLY).',
  too_large: 'This file is larger than the limit for its type.',
  empty: 'This file is empty.',
} as const;

export type ProjectRow = {
  project: typeof workProjects.$inferSelect;
  customerName: string;
  locationName: string | null;
  locationLine1: string | null;
  locationCity: string | null;
  locationLatitude: string | null;
  locationLongitude: string | null;
  jobNumber: string | null;
  jobTitle: string | null;
  jobStatus: string | null;
  mediaCount: number;
  lastMediaAt: string | null;
  coverKey: string | null;
  labels: string[];
  groups: { id: string; name: string }[];
};

/**
 * Project-level filters shared by the photo feed and the documentation dashboard (VIS-027), so a
 * dashboard figure and the feed it opens count the same media. Branch comes from the project's
 * job; standalone projects belong to no branch.
 */
export const projectScope = (q: { branchId?: string; projectStatus?: 'active' | 'completed' }) => [
  q.projectStatus ? sql`"work_projects"."status" = ${q.projectStatus}` : undefined,
  q.branchId
    ? sql`exists (select 1 from jobs j where j.organization_id = "work_projects"."organization_id"
        and j.id = "work_projects"."job_id" and j.branch_id = ${q.branchId})`
    : undefined,
];

/** Projects that are members of a group (VIS-014). */
export const inGroup = (groupId: string) =>
  sql`exists (select 1 from project_group_members gm
    where gm.organization_id = "work_projects"."organization_id"
      and gm.project_id = "work_projects"."id" and gm.group_id = ${groupId})`;

/** Names without case-insensitive repeats, keeping the first spelling. */
function firstSpellings(names: string[]) {
  const seen = new Set<string>();
  return names.filter((n) => !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase()));
}

/** Words for prefix search: letters and digits only, at most five. */
function searchWords(q: string) {
  return (q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 5);
}

/**
 * Work Projects and their media (PRD v1.1 Appendix C, E-VIS-01). Bytes never pass through the
 * API: browsers upload to object storage with a URL bound to the exact type and size, the API
 * then checks what arrived, and the worker verifies the checksum and makes derivatives. The
 * original object is immutable from the moment the upload is confirmed (database trigger).
 */
@Injectable()
export class ProjectsService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(STORAGE) private readonly storage: ObjectStorage,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** A short-lived URL for viewing a stored object. */
  signView(key: string) {
    return this.storage.presignDownload(key, VIEW_URL_SECONDS);
  }

  tx<T>(tenant: TenantContext, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(this.database.db, tenant, fn);
  }

  audit(
    tx: Transaction,
    tenant: TenantContext,
    action: string,
    entity: { type: 'project' | 'media' | 'comment' | 'comparison' | 'album'; id: string },
    metadata: Record<string, unknown>,
  ) {
    return recordAuditEvent(tx, {
      organizationId: tenant.organizationId,
      actor: { type: 'user', userId: tenant.userId },
      action,
      entityType: entity.type,
      entityId: entity.id,
      request: currentRequestContext(),
      metadata,
    });
  }

  /** Technicians see the projects of jobs they hold an active assignment on (C.9). */
  visibility(tenant: TenantContext): SQL | undefined {
    if (tenant.collaboratorProjectId) {
      return sql`"work_projects"."id" = ${tenant.collaboratorProjectId}`;
    }
    if (tenant.permissions.has('project.read')) return undefined;
    return sql`exists (select 1 from job_visits v join visit_assignments a
      on a.organization_id = v.organization_id and a.visit_id = v.id
      where v.organization_id = "work_projects"."organization_id" and v.job_id = "work_projects"."job_id"
        and a.user_id = ${tenant.userId} and a.status <> 'removed')`;
  }

  selectProjects(tx: Transaction) {
    return tx
      .select({
        project: workProjects,
        customerName: customers.displayName,
        locationName: serviceLocations.name,
        locationLine1: serviceLocations.line1,
        locationCity: serviceLocations.city,
        locationLatitude: serviceLocations.latitude,
        locationLongitude: serviceLocations.longitude,
        jobNumber: jobs.number,
        jobTitle: jobs.title,
        jobStatus: jobs.status,
        mediaCount: sql<number>`(select count(*)::int from media_assets m
          where m.organization_id = "work_projects"."organization_id"
            and m.project_id = "work_projects"."id"
            and m.status in ('processing', 'ready') and m.archived_at is null)`,
        lastMediaAt: sql<string | null>`(select max(m.uploaded_at) from media_assets m
          where m.organization_id = "work_projects"."organization_id"
            and m.project_id = "work_projects"."id"
            and m.status in ('processing', 'ready') and m.archived_at is null)`,
        coverKey: sql<string | null>`(select mv.object_key from media_assets m
          join media_variants mv on mv.organization_id = m.organization_id and mv.asset_id = m.id
            and mv.purpose = 'thumbnail'
          where m.organization_id = "work_projects"."organization_id"
            and m.project_id = "work_projects"."id"
            and m.status = 'ready' and m.archived_at is null
          order by m.id desc limit 1)`,
        groups: sql<{ id: string; name: string }[]>`(select coalesce(
            json_agg(json_build_object('id', g.id, 'name', g.name) order by lower(g.name)), '[]'::json)
          from project_group_members gm join project_groups g
            on g.organization_id = gm.organization_id and g.id = gm.group_id
          where gm.organization_id = "work_projects"."organization_id"
            and gm.project_id = "work_projects"."id" and g.archived_at is null)`,
        labels: sql<string[]>`(select coalesce(json_agg(l.name::text order by l.name), '[]'::json)
          from work_project_labels wl join project_labels l
            on l.organization_id = wl.organization_id and l.id = wl.label_id
          where wl.organization_id = "work_projects"."organization_id"
            and wl.project_id = "work_projects"."id")`,
      })
      .from(workProjects)
      .innerJoin(customers, eq(customers.id, workProjects.customerId))
      .leftJoin(serviceLocations, eq(serviceLocations.id, workProjects.serviceLocationId))
      .leftJoin(jobs, eq(jobs.id, workProjects.jobId))
      .$dynamic();
  }

  async summary(row: ProjectRow): Promise<ProjectSummary> {
    const p = row.project;
    return {
      id: p.id,
      name: p.name,
      status: p.status,
      customer: { id: p.customerId, name: row.customerName },
      serviceLocation:
        p.serviceLocationId && row.locationLine1
          ? {
              id: p.serviceLocationId,
              label: [row.locationName, row.locationLine1, row.locationCity]
                .filter(Boolean)
                .join(', '),
              coordinates:
                row.locationLatitude !== null && row.locationLongitude !== null
                  ? {
                      latitude: Number(row.locationLatitude),
                      longitude: Number(row.locationLongitude),
                    }
                  : null,
            }
          : null,
      job:
        p.jobId && row.jobNumber && row.jobTitle && row.jobStatus
          ? {
              id: p.jobId,
              number: row.jobNumber,
              title: row.jobTitle,
              status: row.jobStatus as NonNullable<ProjectSummary['job']>['status'],
            }
          : null,
      mediaCount: row.mediaCount,
      labels: row.labels,
      groups: row.groups,
      coverUrl: row.coverKey
        ? await this.storage.presignDownload(row.coverKey, VIEW_URL_SECONDS)
        : null,
      lastMediaAt: row.lastMediaAt ? new Date(row.lastMediaAt).toISOString() : null,
      archivedAt: p.archivedAt?.toISOString() ?? null,
      createdAt: p.createdAt.toISOString(),
    };
  }

  // ---- Projects --------------------------------------------------------------------------------

  /** The directory filters shared by the list and the grouped views. */
  filters(
    tenant: TenantContext,
    query: Pick<ProjectListQuery, 'state' | 'q' | 'label' | 'groupId' | 'customerId' | 'jobId'>,
  ): (SQL | undefined)[] {
    const conditions: (SQL | undefined)[] = [
      eq(workProjects.organizationId, tenant.organizationId),
      this.visibility(tenant),
    ];
    if (query.state === 'active') conditions.push(isNull(workProjects.archivedAt));
    if (query.state === 'archived') conditions.push(isNotNull(workProjects.archivedAt));
    if (query.customerId) conditions.push(eq(workProjects.customerId, query.customerId));
    if (query.groupId) conditions.push(inGroup(query.groupId));
    if (query.jobId) conditions.push(eq(workProjects.jobId, query.jobId));
    if (query.label) {
      conditions.push(sql`exists (select 1 from work_project_labels wl join project_labels l
        on l.organization_id = wl.organization_id and l.id = wl.label_id
        where wl.organization_id = "work_projects"."organization_id"
          and wl.project_id = "work_projects"."id" and l.name = ${query.label}::citext)`);
    }
    if (query.q) {
      const pattern = `%${likeEscape(query.q)}%`;
      conditions.push(
        or(
          sql`${workProjects.name} ilike ${pattern}`,
          sql`${jobs.number} ilike ${pattern}`,
          sql`${customers.displayName} ilike ${pattern}`,
        ),
      );
    }
    return conditions;
  }

  list(tenant: TenantContext, query: ProjectListQuery) {
    return this.tx(tenant, async (tx) => {
      const conditions = this.filters(tenant, query);
      if (query.cursor) {
        if (!/^[0-9a-f-]{36}$/.test(query.cursor)) {
          throw invalid('query.cursor', 'invalid_cursor', 'Invalid cursor');
        }
        conditions.push(lt(workProjects.id, query.cursor));
      }
      const rows = await this.selectProjects(tx)
        .where(and(...conditions))
        .orderBy(desc(workProjects.id))
        .limit(query.limit + 1);
      const page = rows.slice(0, query.limit);
      return {
        data: await Promise.all(page.map((r) => this.summary(r as ProjectRow))),
        nextCursor: rows.length > query.limit ? page.at(-1)!.project.id : null,
      };
    });
  }

  /** A visible project, optionally locked for update. */
  async project(tx: Transaction, tenant: TenantContext, id: string, lock = false) {
    const query = tx
      .select()
      .from(workProjects)
      .where(
        and(
          eq(workProjects.organizationId, tenant.organizationId),
          eq(workProjects.id, id),
          this.visibility(tenant),
        ),
      );
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw projectNotFound();
    return row;
  }

  async loadProject(tx: Transaction, tenant: TenantContext, id: string): Promise<Project> {
    const [row] = await this.selectProjects(tx).where(
      and(
        eq(workProjects.organizationId, tenant.organizationId),
        eq(workProjects.id, id),
        this.visibility(tenant),
      ),
    );
    if (!row) throw projectNotFound();
    const p = row.project;
    const org = tenant.organizationId;
    const counts = await tx
      .select({ kind: mediaAssets.kind, n: sql<number>`count(*)::int` })
      .from(mediaAssets)
      .where(
        and(
          eq(mediaAssets.organizationId, org),
          eq(mediaAssets.projectId, id),
          inArray(mediaAssets.status, ['processing', 'ready']),
          isNull(mediaAssets.archivedAt),
        ),
      )
      .groupBy(mediaAssets.kind);
    const visits = p.jobId
      ? await tx
          .select({ id: jobVisits.id, startAt: jobVisits.startAt, status: jobVisits.status })
          .from(jobVisits)
          .where(and(eq(jobVisits.organizationId, org), eq(jobVisits.jobId, p.jobId)))
          .orderBy(sql`${jobVisits.startAt} asc nulls last`, asc(jobVisits.id))
      : [];
    const [creator] = p.createdByUserId
      ? await tx.select({ name: users.name }).from(users).where(eq(users.id, p.createdByUserId))
      : [];
    const count = (kind: string) => counts.find((c) => c.kind === kind)?.n ?? 0;
    return {
      ...(await this.summary(row as ProjectRow)),
      description: p.description,
      timezone: p.timezone,
      createdBy:
        p.createdByUserId && creator ? { id: p.createdByUserId, name: creator.name } : null,
      visits: visits.map((v, i) => ({
        id: v.id,
        label: `Visit ${i + 1}`,
        startAt: v.startAt?.toISOString() ?? null,
        status: v.status,
      })),
      counts: { photo: count('photo'), video: count('video'), document: count('document') },
      version: p.version,
      updatedAt: p.updatedAt.toISOString(),
    };
  }

  get(tenant: TenantContext, id: string) {
    return this.tx(tenant, (tx) => this.loadProject(tx, tenant, id));
  }

  create(tenant: TenantContext, input: CreateProjectInput): Promise<Project> {
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const [customer] = await tx
        .select({ status: customers.status })
        .from(customers)
        .where(and(eq(customers.organizationId, org), eq(customers.id, input.customerId)));
      if (!customer) throw invalid('body.customerId', 'invalid_customer', 'Choose a customer');
      if (customer.status !== 'active') {
        throw invalid('body.customerId', 'customer_archived', 'This customer is archived');
      }
      if (input.serviceLocationId) await this.checkLocation(tx, tenant, input);
      const [{ timezone }] = (await tx
        .select({ timezone: organizations.timezone })
        .from(organizations)
        .where(eq(organizations.id, org))) as [{ timezone: string }];
      const [row] = await tx
        .insert(workProjects)
        .values({ ...input, organizationId: org, timezone, createdByUserId: tenant.userId })
        .returning({ id: workProjects.id });
      await this.audit(
        tx,
        tenant,
        'project.created',
        { type: 'project', id: row!.id },
        { projectId: row!.id, customerId: input.customerId, name: input.name },
      );
      return this.loadProject(tx, tenant, row!.id);
    });
  }

  private async checkLocation(
    tx: Transaction,
    tenant: TenantContext,
    input: { customerId: string; serviceLocationId: string | null },
  ) {
    const [location] = await tx
      .select({ customerId: serviceLocations.customerId })
      .from(serviceLocations)
      .where(
        and(
          eq(serviceLocations.organizationId, tenant.organizationId),
          eq(serviceLocations.id, input.serviceLocationId!),
        ),
      );
    if (!location || location.customerId !== input.customerId) {
      throw invalid(
        'body.serviceLocationId',
        'invalid_location',
        "Choose one of this customer's service locations",
      );
    }
  }

  update(tenant: TenantContext, id: string, input: UpdateProjectInput): Promise<Project> {
    return this.tx(tenant, async (tx) => {
      const before = await this.project(tx, tenant, id, true);
      if (before.version !== input.version) throw conflict('project');
      if (before.archivedAt) throw archived();
      const { version, labels, ...changes } = input;
      if (changes.serviceLocationId) {
        await this.checkLocation(tx, tenant, {
          customerId: before.customerId,
          serviceLocationId: changes.serviceLocationId,
        });
      }
      const changed = Object.keys(changes).filter(
        (k) => changes[k as keyof typeof changes] !== before[k as keyof typeof before],
      );
      if (labels && (await this.setLabels(tx, tenant, id, labels))) changed.push('labels');
      if (changed.length > 0) {
        await tx
          .update(workProjects)
          .set({ ...changes, version: version + 1 })
          .where(
            and(eq(workProjects.organizationId, tenant.organizationId), eq(workProjects.id, id)),
          );
        await this.audit(
          tx,
          tenant,
          'project.updated',
          { type: 'project', id },
          { projectId: id, changed, ...(labels && changed.includes('labels') ? { labels } : {}) },
        );
      }
      return this.loadProject(tx, tenant, id);
    });
  }

  /** Replaces a project's labels, creating unknown ones. True when the set changed. */
  private async setLabels(tx: Transaction, tenant: TenantContext, id: string, names: string[]) {
    const org = tenant.organizationId;
    const wanted = firstSpellings(names);
    if (wanted.length > 0) {
      await tx
        .insert(projectLabels)
        .values(wanted.map((name) => ({ organizationId: org, name })))
        .onConflictDoNothing();
    }
    const ids =
      wanted.length === 0
        ? []
        : (
            await tx
              .select({ id: projectLabels.id })
              .from(projectLabels)
              .where(
                and(eq(projectLabels.organizationId, org), inArray(projectLabels.name, wanted)),
              )
          ).map((r) => r.id);
    const current = (
      await tx
        .select({ id: workProjectLabels.labelId })
        .from(workProjectLabels)
        .where(and(eq(workProjectLabels.organizationId, org), eq(workProjectLabels.projectId, id)))
    ).map((r) => r.id);
    const add = ids.filter((l) => !current.includes(l));
    const remove = current.filter((l) => !ids.includes(l));
    if (remove.length > 0) {
      await tx
        .delete(workProjectLabels)
        .where(
          and(
            eq(workProjectLabels.organizationId, org),
            eq(workProjectLabels.projectId, id),
            inArray(workProjectLabels.labelId, remove),
          ),
        );
    }
    if (add.length > 0) {
      await tx
        .insert(workProjectLabels)
        .values(add.map((labelId) => ({ organizationId: org, projectId: id, labelId })));
    }
    return add.length + remove.length > 0;
  }

  labels(tenant: TenantContext): Promise<{ data: MediaTagSummary[] }> {
    return this.tx(tenant, async (tx) => {
      const rows = await tx
        .select({
          id: projectLabels.id,
          name: projectLabels.name,
          count: sql<number>`(select count(*)::int from work_project_labels wl
            where wl.organization_id = "project_labels"."organization_id"
              and wl.label_id = "project_labels"."id")`,
        })
        .from(projectLabels)
        .where(eq(projectLabels.organizationId, tenant.organizationId))
        .orderBy(asc(projectLabels.name));
      return { data: rows.filter((r) => r.count > 0) };
    });
  }

  setArchived(
    tenant: TenantContext,
    id: string,
    archive: boolean,
    version: number,
  ): Promise<Project> {
    return this.tx(tenant, async (tx) => {
      const before = await this.project(tx, tenant, id, true);
      if (before.version !== version) throw conflict('project');
      if (Boolean(before.archivedAt) !== archive) {
        await tx
          .update(workProjects)
          .set({ archivedAt: archive ? sql`now()` : null, version: version + 1 })
          .where(
            and(eq(workProjects.organizationId, tenant.organizationId), eq(workProjects.id, id)),
          );
        await this.audit(
          tx,
          tenant,
          archive ? 'project.archived' : 'project.restored',
          { type: 'project', id },
          { projectId: id },
        );
      }
      return this.loadProject(tx, tenant, id);
    });
  }

  /** VIS-011: media and project events plus the linked job's events, newest first. */
  activity(tenant: TenantContext, id: string): Promise<{ data: TimelineEntry[] }> {
    return this.tx(tenant, async (tx) => {
      const p = await this.project(tx, tenant, id);
      const scope = [
        sql`${auditEvents.metadata}->>'projectId' = ${id}`,
        sql`${auditEvents.metadata}->>'fromProjectId' = ${id}`,
        and(eq(auditEvents.entityType, 'project'), eq(auditEvents.entityId, id)),
      ];
      if (p.jobId) {
        scope.push(and(eq(auditEvents.entityType, 'job'), eq(auditEvents.entityId, p.jobId)));
      }
      const rows = await tx
        .select(timelineEventColumns)
        .from(auditEvents)
        .leftJoin(users, eq(users.id, auditEvents.actorUserId))
        .where(and(eq(auditEvents.organizationId, tenant.organizationId), or(...scope)))
        .orderBy(desc(auditEvents.id))
        .limit(100);
      return { data: rows.map(eventEntry) };
    });
  }

  // ---- Media -----------------------------------------------------------------------------------

  canEdit(tenant: TenantContext, asset: MediaAsset) {
    return (
      tenant.permissions.has('media.manage') ||
      (tenant.permissions.has('media.upload') && asset.uploadedByUserId === tenant.userId)
    );
  }

  async present(tx: Transaction, tenant: TenantContext, assets: MediaAsset[]): Promise<Media[]> {
    if (assets.length === 0) return [];
    const org = tenant.organizationId;
    const ids = assets.map((a) => a.id);
    const variants = await tx
      .select({
        assetId: mediaVariants.assetId,
        purpose: mediaVariants.purpose,
        key: mediaVariants.objectKey,
      })
      .from(mediaVariants)
      .where(and(eq(mediaVariants.organizationId, org), inArray(mediaVariants.assetId, ids)));
    const uploaderIds = [...new Set(assets.map((a) => a.uploadedByUserId))];
    const people = await tx
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, uploaderIds));
    const jobIds = [...new Set(assets.map((a) => a.jobId).filter((j): j is string => !!j))];
    const jobRows =
      jobIds.length === 0
        ? []
        : await tx
            .select({ id: jobs.id, number: jobs.number })
            .from(jobs)
            .where(and(eq(jobs.organizationId, org), inArray(jobs.id, jobIds)));
    const tagRows = await tx
      .select({ assetId: mediaAssetTags.assetId, id: mediaTags.id, name: mediaTags.name })
      .from(mediaAssetTags)
      .innerJoin(
        mediaTags,
        and(
          eq(mediaTags.organizationId, mediaAssetTags.organizationId),
          eq(mediaTags.id, mediaAssetTags.tagId),
        ),
      )
      .where(and(eq(mediaAssetTags.organizationId, org), inArray(mediaAssetTags.assetId, ids)))
      .orderBy(asc(mediaTags.name));
    const commentCounts = await tx
      .select({ assetId: projectComments.assetId, n: sql<number>`count(*)::int` })
      .from(projectComments)
      .where(
        and(
          eq(projectComments.organizationId, org),
          inArray(projectComments.assetId, ids),
          isNull(projectComments.withdrawnAt),
        ),
      )
      .groupBy(projectComments.assetId);
    const revisions = await tx
      .select({
        assetId: mediaAnnotationRevisions.assetId,
        n: sql<number>`max(${mediaAnnotationRevisions.revision})::int`,
      })
      .from(mediaAnnotationRevisions)
      .where(
        and(
          eq(mediaAnnotationRevisions.organizationId, org),
          inArray(mediaAnnotationRevisions.assetId, ids),
        ),
      )
      .groupBy(mediaAnnotationRevisions.assetId);
    const sign = (key: string | undefined) =>
      key ? this.storage.presignDownload(key, VIEW_URL_SECONDS) : Promise.resolve(null);
    return Promise.all(
      assets.map(async (a) => {
        const variant = (purpose: string) =>
          variants.find((v) => v.assetId === a.id && v.purpose === purpose)?.key;
        const job = jobRows.find((j) => j.id === a.jobId);
        const stored = a.status === 'processing' || a.status === 'ready';
        return {
          id: a.id,
          projectId: a.projectId,
          job: job ? { id: job.id, number: job.number } : null,
          visitId: a.visitId,
          kind: a.kind,
          status: a.status,
          failureReason: a.failureReason,
          category: a.category,
          caption: a.caption,
          originalFilename: a.originalFilename,
          contentType: a.contentType,
          sizeBytes: a.sizeBytes,
          checksumSha256: a.checksumSha256,
          width: a.width,
          height: a.height,
          capturedAt: a.capturedAt?.toISOString() ?? null,
          capturedTzOffsetMinutes: a.capturedTzOffsetMinutes,
          location:
            a.latitude !== null && a.longitude !== null && a.locationSource
              ? {
                  latitude: Number(a.latitude),
                  longitude: Number(a.longitude),
                  accuracyM: a.locationAccuracyM === null ? null : Number(a.locationAccuracyM),
                  source: a.locationSource,
                }
              : null,
          device: a.device,
          uploadedBy: {
            id: a.uploadedByUserId,
            name: people.find((p) => p.id === a.uploadedByUserId)?.name ?? '',
          },
          uploadedAt: a.uploadedAt?.toISOString() ?? null,
          createdAt: a.createdAt.toISOString(),
          archivedAt: a.archivedAt?.toISOString() ?? null,
          urls: {
            thumbnail: await sign(variant('thumbnail')),
            preview: await sign(variant('preview')),
            original: stored ? await sign(a.objectKey) : null,
          },
          tags: tagRows.filter((t) => t.assetId === a.id).map((t) => ({ id: t.id, name: t.name })),
          commentCount: commentCounts.find((c) => c.assetId === a.id)?.n ?? 0,
          annotationRevision: revisions.find((r) => r.assetId === a.id)?.n ?? null,
          canEdit: this.canEdit(tenant, a),
          version: a.version,
        };
      }),
    );
  }

  /** A media asset in a project the caller can see; optionally locked. */
  async asset(tx: Transaction, tenant: TenantContext, id: string, lock = false) {
    const query = tx
      .select({ asset: mediaAssets })
      .from(mediaAssets)
      .innerJoin(workProjects, eq(workProjects.id, mediaAssets.projectId))
      .where(
        and(
          eq(mediaAssets.organizationId, tenant.organizationId),
          eq(mediaAssets.id, id),
          this.visibility(tenant),
        ),
      );
    const [row] = lock ? await query.for('update', { of: mediaAssets }) : await query;
    if (!row) throw mediaNotFound();
    // VIS-034: archived items are out of the project for everyone but those who can restore them.
    if (row.asset.archivedAt && !tenant.permissions.has('media.delete')) throw mediaNotFound();
    return row.asset;
  }

  private async one(tx: Transaction, tenant: TenantContext, id: string): Promise<Media> {
    const asset = await this.asset(tx, tenant, id);
    return (await this.present(tx, tenant, [asset]))[0]!;
  }

  /** Filters shared by a project's library and the company feed. */
  mediaFilters(query: {
    kind?: string;
    category?: string;
    visitId?: string;
    tagId?: string;
    albumId?: string;
    q?: string;
  }): (SQL | undefined)[] {
    const conditions: (SQL | undefined)[] = [];
    if (query.kind) conditions.push(eq(mediaAssets.kind, query.kind as Media['kind']));
    if (query.category)
      conditions.push(eq(mediaAssets.category, query.category as NonNullable<Media['category']>));
    if (query.visitId) conditions.push(eq(mediaAssets.visitId, query.visitId));
    if (query.tagId) {
      conditions.push(sql`exists (select 1 from media_asset_tags t
        where t.organization_id = "media_assets"."organization_id"
        and t.asset_id = "media_assets"."id" and t.tag_id = ${query.tagId})`);
    }
    for (const word of searchWords(query.q ?? '')) {
      // VIS-033: every word must prefix-match the caption or file name, or start a tag,
      conditions.push(
        or(
          sql`to_tsvector('simple', ${mediaAssets.caption} || ' ' || ${mediaAssets.originalFilename})
          @@ to_tsquery('simple', ${`${word}:*`})`,
          sql`${mediaAssets.originalFilename} ilike ${`%${likeEscape(word)}%`}`,
          sql`exists (select 1 from media_asset_tags t join media_tags g
          on g.organization_id = t.organization_id and g.id = t.tag_id
          where t.organization_id = "media_assets"."organization_id"
            and t.asset_id = "media_assets"."id" and g.name ilike ${`${likeEscape(word)}%`})`,
          // VIS-008: or appear in the text read from the photo, as people corrected it.
          sql`exists (select 1 from media_text_scans s
          where s.organization_id = "media_assets"."organization_id"
            and s.asset_id = "media_assets"."id" and s.text ilike ${`%${likeEscape(word)}%`})`,
        ),
      );
    }
    if (query.albumId) {
      conditions.push(sql`exists (select 1 from media_album_items i
        where i.organization_id = "media_assets"."organization_id"
          and i.asset_id = "media_assets"."id" and i.album_id = ${query.albumId})`);
    }
    return conditions;
  }

  listMedia(tenant: TenantContext, projectId: string, query: MediaListQuery) {
    if (query.archived && !tenant.permissions.has('media.delete')) {
      throw new ApiError(
        403,
        'forbidden',
        'Only people who can archive items can see archived ones.',
      );
    }
    return this.tx(tenant, async (tx) => {
      await this.project(tx, tenant, projectId);
      const conditions: (SQL | undefined)[] = [
        eq(mediaAssets.organizationId, tenant.organizationId),
        eq(mediaAssets.projectId, projectId),
        // An unconfirmed upload belongs to the device still sending it.
        ne(mediaAssets.status, 'uploading'),
        query.archived ? isNotNull(mediaAssets.archivedAt) : isNull(mediaAssets.archivedAt),
      ];
      conditions.push(...this.mediaFilters(query));
      if (query.cursor) {
        if (!/^[0-9a-f-]{36}$/.test(query.cursor)) {
          throw invalid('query.cursor', 'invalid_cursor', 'Invalid cursor');
        }
        conditions.push(lt(mediaAssets.id, query.cursor));
      }
      const rows = await tx
        .select()
        .from(mediaAssets)
        .where(and(...conditions))
        .orderBy(desc(mediaAssets.id))
        .limit(query.limit + 1);
      const page = rows.slice(0, query.limit);
      return {
        data: await this.present(tx, tenant, page),
        nextCursor: rows.length > query.limit ? page.at(-1)!.id : null,
      };
    });
  }

  getMedia(tenant: TenantContext, id: string) {
    return this.tx(tenant, (tx) => this.one(tx, tenant, id));
  }

  private async checkVisit(
    tx: Transaction,
    tenant: TenantContext,
    project: { jobId: string | null },
    visitId: string | null,
    path: string,
  ) {
    if (!visitId) return;
    const [visit] = project.jobId
      ? await tx
          .select({ id: jobVisits.id })
          .from(jobVisits)
          .where(
            and(
              eq(jobVisits.organizationId, tenant.organizationId),
              eq(jobVisits.id, visitId),
              eq(jobVisits.jobId, project.jobId),
            ),
          )
      : [];
    if (!visit) throw invalid(path, 'invalid_visit', "Choose one of this job's visits");
  }

  /** VIS-001: the asset row exists before any bytes do; the URL is bound to its type and size. */
  createUpload(
    tenant: TenantContext,
    projectId: string,
    input: CreateUploadInput,
  ): Promise<UploadSession> {
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const project = await this.project(tx, tenant, projectId, true);
      if (project.archivedAt) throw archived();

      if (input.id) {
        // A retried request from an offline queue: hand back the same asset.
        const [existing] = await tx
          .select()
          .from(mediaAssets)
          .where(and(eq(mediaAssets.organizationId, org), eq(mediaAssets.id, input.id)));
        if (existing) {
          if (
            existing.projectId !== projectId ||
            existing.uploadedByUserId !== tenant.userId ||
            existing.checksumSha256 !== input.checksumSha256
          ) {
            throw new ApiError(409, 'media_id_conflict', 'This upload id is already in use.');
          }
          return {
            media: (await this.present(tx, tenant, [existing]))[0]!,
            upload: existing.status === 'uploading' ? await this.uploadUrl(existing) : null,
          };
        }
      }

      const problem = checkMediaUpload(input.contentType, input.sizeBytes);
      if (problem) {
        throw invalid(
          problem === 'unsupported_type' ? 'body.contentType' : 'body.sizeBytes',
          problem,
          UPLOAD_PROBLEMS[problem],
        );
      }
      await this.checkVisit(tx, tenant, project, input.visitId, 'body.visitId');

      const id = input.id ?? newId();
      const [asset] = await tx
        .insert(mediaAssets)
        .values({
          id,
          organizationId: org,
          projectId,
          jobId: project.jobId,
          visitId: input.visitId,
          kind: MEDIA_CONTENT_TYPES[input.contentType],
          category: input.category,
          caption: input.caption,
          originalFilename: input.fileName,
          objectKey: mediaObjectKey(org, id, 'original'),
          contentType: input.contentType,
          sizeBytes: input.sizeBytes,
          checksumSha256: input.checksumSha256,
          capturedAt: input.capturedAt ? new Date(input.capturedAt) : null,
          capturedTzOffsetMinutes: input.capturedTzOffsetMinutes,
          latitude: input.location ? String(input.location.latitude) : null,
          longitude: input.location ? String(input.location.longitude) : null,
          locationAccuracyM:
            input.location?.accuracyM == null ? null : String(input.location.accuracyM),
          locationSource: input.location?.source ?? null,
          device: input.device,
          uploadedByUserId: tenant.userId,
          uploadedByCollaboratorId: tenant.collaboratorId ?? null,
          uploadExpiresAt: new Date(Date.now() + UPLOAD_URL_SECONDS * 1000),
        })
        .returning();
      return {
        media: (await this.present(tx, tenant, [asset!]))[0]!,
        upload: await this.uploadUrl(asset!),
      };
    });
  }

  private async uploadUrl(asset: MediaAsset): Promise<NonNullable<UploadSession['upload']>> {
    const url = await this.storage.presignUpload(
      asset.objectKey,
      asset.contentType,
      asset.sizeBytes,
      UPLOAD_URL_SECONDS,
    );
    return {
      url,
      method: 'PUT',
      headers: { 'Content-Type': asset.contentType },
      expiresAt: new Date(Date.now() + UPLOAD_URL_SECONDS * 1000).toISOString(),
    };
  }

  /**
   * Confirms an upload. The stored object's size and leading bytes must match what was
   * declared; a mismatch marks the asset failed (visible, never silently dropped) and removes
   * the bytes. Otherwise the asset moves to `processing` and the worker verifies the checksum.
   */
  complete(tenant: TenantContext, id: string): Promise<Media> {
    return this.tx(tenant, async (tx) => {
      const asset = await this.asset(tx, tenant, id, true);
      if (asset.uploadedByUserId !== tenant.userId && !tenant.permissions.has('media.manage')) {
        throw mediaNotFound();
      }
      if (asset.status !== 'uploading') return this.one(tx, tenant, id);

      const object = await this.storage.head(asset.objectKey);
      if (!object) {
        throw new ApiError(
          409,
          'upload_missing',
          'The file has not arrived yet. Upload it again, then confirm.',
        );
      }
      const sniffed = sniffMediaType(
        await this.storage.readPrefix(asset.objectKey, MEDIA_SNIFF_BYTES),
      );
      const rejected =
        object.size !== asset.sizeBytes
          ? 'size_mismatch'
          : !sniffed || !sniffMatchesDeclared(asset.contentType as MediaContentType, sniffed)
            ? 'unsupported_content'
            : null;
      const org = tenant.organizationId;
      if (rejected) {
        await this.storage.delete(asset.objectKey);
        await tx
          .update(mediaAssets)
          .set({
            status: 'failed',
            failureReason: rejected,
            uploadExpiresAt: null,
            uploadedAt: sql`now()`,
          })
          .where(and(eq(mediaAssets.organizationId, org), eq(mediaAssets.id, id)));
        await this.audit(
          tx,
          tenant,
          'media.rejected',
          { type: 'media', id },
          { projectId: asset.projectId, reason: rejected, fileName: asset.originalFilename },
        );
        return this.one(tx, tenant, id);
      }
      await tx
        .update(mediaAssets)
        .set({ status: 'processing', uploadExpiresAt: null, uploadedAt: sql`now()` })
        .where(and(eq(mediaAssets.organizationId, org), eq(mediaAssets.id, id)));
      await enqueueOutboxEvent(tx, {
        organizationId: org,
        eventType: 'media.uploaded',
        aggregateType: 'media',
        aggregateId: id,
        payload: { mediaId: id },
      });
      await this.audit(
        tx,
        tenant,
        'media.uploaded',
        { type: 'media', id },
        {
          projectId: asset.projectId,
          jobId: asset.jobId,
          visitId: asset.visitId,
          kind: asset.kind,
          fileName: asset.originalFilename,
        },
      );
      return this.one(tx, tenant, id);
    });
  }

  updateMedia(tenant: TenantContext, id: string, input: UpdateMediaInput): Promise<Media> {
    return this.tx(tenant, async (tx) => {
      const asset = await this.asset(tx, tenant, id, true);
      if (!this.canEdit(tenant, asset)) {
        throw new ApiError(403, 'forbidden', 'You can only edit your own uploads.');
      }
      if (asset.archivedAt)
        throw new ApiError(409, 'media_archived', 'Restore this item to edit it.');
      if (asset.version !== input.version) throw conflict('photo');
      const { version, ...changes } = input;
      if (changes.visitId !== undefined) {
        const [project] = await tx
          .select({ jobId: workProjects.jobId })
          .from(workProjects)
          .where(
            and(
              eq(workProjects.organizationId, tenant.organizationId),
              eq(workProjects.id, asset.projectId),
            ),
          );
        await this.checkVisit(tx, tenant, project!, changes.visitId, 'body.visitId');
      }
      const changed = Object.keys(changes).filter(
        (k) => changes[k as keyof typeof changes] !== asset[k as keyof MediaAsset],
      );
      if (changed.length > 0) {
        await tx
          .update(mediaAssets)
          .set({ ...changes, version: version + 1 })
          .where(
            and(eq(mediaAssets.organizationId, tenant.organizationId), eq(mediaAssets.id, id)),
          );
        await this.audit(
          tx,
          tenant,
          'media.updated',
          { type: 'media', id },
          { projectId: asset.projectId, changed, fileName: asset.originalFilename },
        );
      }
      return this.one(tx, tenant, id);
    });
  }

  /** VIS-001: correcting the project is allowed and always audited on both projects' feeds. */
  moveMedia(tenant: TenantContext, id: string, input: MoveMediaInput): Promise<Media> {
    return this.tx(tenant, async (tx) => {
      await this.moveIn(tx, tenant, id, input);
      return this.one(tx, tenant, id);
    });
  }

  async moveIn(
    tx: Transaction,
    tenant: TenantContext,
    id: string,
    input: { projectId: string; reason: string; version?: number },
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    const asset = await this.asset(tx, tenant, id, true);
    if (input.version !== undefined && asset.version !== input.version) throw conflict('photo');
    if (asset.projectId === input.projectId) return;
    let target;
    try {
      target = await this.project(tx, tenant, input.projectId);
    } catch {
      throw invalid('body.projectId', 'invalid_project', 'Choose another project');
    }
    if (target.archivedAt) throw archived();
    await tx
      .update(mediaAssets)
      .set({
        projectId: target.id,
        jobId: target.jobId,
        visitId: null,
        version: asset.version + 1,
      })
      .where(and(eq(mediaAssets.organizationId, tenant.organizationId), eq(mediaAssets.id, id)));
    await this.audit(
      tx,
      tenant,
      'media.moved',
      { type: 'media', id },
      {
        projectId: target.id,
        fromProjectId: asset.projectId,
        reason: input.reason,
        fileName: asset.originalFilename,
        ...extra,
      },
    );
    // Albums and before/after pairs belong to the old project; the asset leaves them.
    await tx
      .delete(mediaAlbumItems)
      .where(
        and(
          eq(mediaAlbumItems.organizationId, tenant.organizationId),
          eq(mediaAlbumItems.assetId, id),
        ),
      );
    const pairs = await tx
      .update(mediaComparisons)
      .set({ archivedAt: sql`now()`, version: sql`${mediaComparisons.version} + 1` })
      .where(
        and(
          eq(mediaComparisons.organizationId, tenant.organizationId),
          isNull(mediaComparisons.archivedAt),
          or(eq(mediaComparisons.beforeAssetId, id), eq(mediaComparisons.afterAssetId, id)),
        ),
      )
      .returning({ id: mediaComparisons.id, title: mediaComparisons.title });
    for (const pair of pairs) {
      await this.audit(
        tx,
        tenant,
        'comparison.archived',
        { type: 'comparison', id: pair.id },
        { projectId: asset.projectId, title: pair.title, reason: 'photo_moved' },
      );
    }
  }

  /** VIS-034: archiving hides an asset; the original object and its row are retained. */
  archiveMedia(tenant: TenantContext, id: string, input: ArchiveMediaInput): Promise<Media> {
    return this.tx(tenant, async (tx) => {
      await this.archiveIn(tx, tenant, id, input);
      return this.one(tx, tenant, id);
    });
  }

  async archiveIn(
    tx: Transaction,
    tenant: TenantContext,
    id: string,
    input: { reason: string; version?: number },
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    const asset = await this.asset(tx, tenant, id, true);
    if (input.version !== undefined && asset.version !== input.version) throw conflict('photo');
    if (!asset.archivedAt) {
      await tx
        .update(mediaAssets)
        .set({
          archivedAt: sql`now()`,
          archivedByUserId: tenant.userId,
          version: asset.version + 1,
        })
        .where(and(eq(mediaAssets.organizationId, tenant.organizationId), eq(mediaAssets.id, id)));
      await this.audit(
        tx,
        tenant,
        'media.archived',
        { type: 'media', id },
        {
          projectId: asset.projectId,
          reason: input.reason,
          fileName: asset.originalFilename,
          ...extra,
        },
      );
    }
  }

  /** VIS-034: an archived asset comes back into its project as it was. */
  restoreMedia(tenant: TenantContext, id: string, version: number): Promise<Media> {
    return this.tx(tenant, async (tx) => {
      const asset = await this.asset(tx, tenant, id, true);
      if (!asset.archivedAt) throw new ApiError(409, 'not_archived', 'This item is not archived.');
      if (asset.version !== version) throw conflict('photo');
      await tx
        .update(mediaAssets)
        .set({ archivedAt: null, archivedByUserId: null, version: asset.version + 1 })
        .where(and(eq(mediaAssets.organizationId, tenant.organizationId), eq(mediaAssets.id, id)));
      await this.audit(
        tx,
        tenant,
        'media.restored',
        { type: 'media', id },
        { projectId: asset.projectId, fileName: asset.originalFilename },
      );
      return this.one(tx, tenant, id);
    });
  }

  /**
   * VIS-034: saving an original takes evidence out of the system, so each download is audited.
   * The link is short-lived and asks the browser to save the file under its original name.
   */
  downloadMedia(tenant: TenantContext, id: string): Promise<MediaDownload> {
    return this.tx(tenant, async (tx) => ({
      ...(await this.downloadIn(tx, tenant, id)),
      expiresAt: this.downloadExpiry(),
    }));
  }

  downloadExpiry() {
    return new Date(Date.now() + DOWNLOAD_URL_SECONDS * 1000).toISOString();
  }

  /** Signs and audits one original's download inside the caller's transaction. */
  async downloadIn(
    tx: Transaction,
    tenant: TenantContext,
    id: string,
    extra: Record<string, unknown> = {},
  ) {
    const asset = await this.asset(tx, tenant, id);
    if (asset.status !== 'processing' && asset.status !== 'ready') {
      throw new ApiError(409, 'not_available', 'This file cannot be downloaded.');
    }
    const url = await this.storage.presignDownload(asset.objectKey, DOWNLOAD_URL_SECONDS, {
      downloadName: asset.originalFilename,
    });
    await this.audit(
      tx,
      tenant,
      'media.downloaded',
      { type: 'media', id },
      { projectId: asset.projectId, fileName: asset.originalFilename, ...extra },
    );
    return { url, fileName: asset.originalFilename };
  }

  /**
   * VIS-010: a JPEG copy of a photo with the company logo on it, made from the preview (or the
   * blurred copy when the photo has blur areas, VIS-009). The original is never touched, and the
   * plain download stays available for internal use. Each copy is audited.
   */
  watermarked(tenant: TenantContext, id: string): Promise<{ filename: string; body: Buffer }> {
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const asset = await this.asset(tx, tenant, id);
      if (asset.kind !== 'photo' || asset.status !== 'ready' || asset.archivedAt) {
        throw new ApiError(409, 'not_available', 'Only ready photos can be watermarked.');
      }
      const profile = await loadWatermarkProfile(tx, org);
      const logoHead = profile.logoKey ? await this.storage.head(profile.logoKey) : null;
      if (!profile.logoKey || !logoHead) {
        throw new ApiError(409, 'no_logo', 'Upload a logo under Settings → Business first.');
      }
      const redaction = (await exportMarkup(tx, org, [id])).get(id)?.redaction ?? null;
      let key: string | null;
      if (redaction) {
        if (redaction.status !== 'ready') {
          throw new ApiError(
            409,
            redaction.status === 'pending' ? 'redaction_pending' : 'redaction_failed',
            redaction.status === 'pending'
              ? 'The blurred copy is still being made. Try again in a moment.'
              : 'The blurred copy could not be made, so the photo cannot leave the app.',
          );
        }
        key = redaction.key;
      } else {
        const [preview] = await tx
          .select({ key: mediaVariants.objectKey })
          .from(mediaVariants)
          .where(
            and(
              eq(mediaVariants.organizationId, org),
              eq(mediaVariants.assetId, id),
              eq(mediaVariants.purpose, 'preview'),
            ),
          );
        key = preview?.key ?? null;
      }
      const head = key ? await this.storage.head(key) : null;
      if (!key || !head) {
        throw new ApiError(409, 'not_available', 'This photo is still being processed.');
      }
      const [image, logo] = await Promise.all([
        this.storage.readPrefix(key, head.size),
        this.storage.readPrefix(profile.logoKey, logoHead.size),
      ]);
      const out = await watermarkedJpeg(Buffer.from(image), Buffer.from(logo), profile);
      await this.audit(
        tx,
        tenant,
        'media.watermarked_downloaded',
        { type: 'media', id },
        {
          projectId: asset.projectId,
          fileName: asset.originalFilename,
          blurred: !!redaction,
          watermark: {
            position: profile.position,
            scalePercent: profile.scalePercent,
            opacityPercent: profile.opacityPercent,
          },
        },
      );
      const stem = asset.originalFilename.replace(/\.[^.]*$/, '').replace(/[^\w-]+/g, '-');
      return { filename: `${stem || 'photo'}-watermarked.jpg`, body: out.data };
    });
  }

  /** VIS-034: the asset's own audit trail, including comments made on it. */
  mediaHistory(tenant: TenantContext, id: string): Promise<{ data: TimelineEntry[] }> {
    return this.tx(tenant, async (tx) => {
      await this.asset(tx, tenant, id);
      const org = tenant.organizationId;
      const rows = await tx
        .select(timelineEventColumns)
        .from(auditEvents)
        .leftJoin(users, eq(users.id, auditEvents.actorUserId))
        .where(
          and(
            eq(auditEvents.organizationId, org),
            or(
              and(eq(auditEvents.entityType, 'media'), eq(auditEvents.entityId, id)),
              and(
                eq(auditEvents.entityType, 'comment'),
                inArray(
                  auditEvents.entityId,
                  tx
                    .select({ id: projectComments.id })
                    .from(projectComments)
                    .where(
                      and(eq(projectComments.organizationId, org), eq(projectComments.assetId, id)),
                    ),
                ),
              ),
            ),
          ),
        )
        .orderBy(desc(auditEvents.id))
        .limit(100);
      return { data: rows.map(eventEntry) };
    });
  }

  // ---- Tags (VIS-012) ---------------------------------------------------------------------------

  tags(tenant: TenantContext): Promise<{ data: MediaTagSummary[] }> {
    return this.tx(tenant, async (tx) => {
      const rows = await tx
        .select({
          id: mediaTags.id,
          name: mediaTags.name,
          count: sql<number>`(select count(*)::int from media_asset_tags t
            join media_assets m on m.organization_id = t.organization_id and m.id = t.asset_id
            where t.organization_id = "media_tags"."organization_id" and t.tag_id = "media_tags"."id"
              and m.archived_at is null and m.status in ('processing', 'ready'))`,
        })
        .from(mediaTags)
        .where(eq(mediaTags.organizationId, tenant.organizationId))
        .orderBy(asc(mediaTags.name));
      return { data: rows.filter((r) => r.count > 0) };
    });
  }

  tagMedia(tenant: TenantContext, id: string, input: TagMediaInput): Promise<Media> {
    return this.tx(tenant, async (tx) => {
      await this.tagIn(tx, tenant, id, input);
      return this.one(tx, tenant, id);
    });
  }

  async tagIn(
    tx: Transaction,
    tenant: TenantContext,
    id: string,
    input: TagMediaInput,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    const org = tenant.organizationId;
    const asset = await this.asset(tx, tenant, id, true);
    if (!this.canEdit(tenant, asset)) {
      throw new ApiError(403, 'forbidden', 'You can only tag your own uploads.');
    }
    if (asset.archivedAt) {
      throw new ApiError(409, 'media_archived', 'This photo is archived.');
    }
    const add = firstSpellings(input.add);
    if (add.length > 0) {
      await tx
        .insert(mediaTags)
        .values(add.map((name) => ({ organizationId: org, name, createdByUserId: tenant.userId })))
        .onConflictDoNothing();
    }
    const addIds =
      add.length === 0
        ? []
        : await tx
            .select({ id: mediaTags.id, name: mediaTags.name })
            .from(mediaTags)
            .where(and(eq(mediaTags.organizationId, org), inArray(mediaTags.name, add)));
    const remove = input.remove.filter((r) => !addIds.some((a) => a.id === r));
    const removed =
      remove.length === 0
        ? []
        : await tx
            .delete(mediaAssetTags)
            .where(
              and(
                eq(mediaAssetTags.organizationId, org),
                eq(mediaAssetTags.assetId, id),
                inArray(mediaAssetTags.tagId, remove),
              ),
            )
            .returning({ tagId: mediaAssetTags.tagId });
    const added =
      addIds.length === 0
        ? []
        : await tx
            .insert(mediaAssetTags)
            .values(
              addIds.map((t) => ({
                organizationId: org,
                assetId: id,
                tagId: t.id,
                createdByUserId: tenant.userId,
              })),
            )
            .onConflictDoNothing()
            .returning({ tagId: mediaAssetTags.tagId });
    if (added.length + removed.length > 0) {
      const names = async (tagIds: string[]) =>
        tagIds.length === 0
          ? []
          : (
              await tx
                .select({ name: mediaTags.name })
                .from(mediaTags)
                .where(and(eq(mediaTags.organizationId, org), inArray(mediaTags.id, tagIds)))
            ).map((r) => r.name);
      await this.audit(
        tx,
        tenant,
        'media.tagged',
        { type: 'media', id },
        {
          projectId: asset.projectId,
          fileName: asset.originalFilename,
          added: await names(added.map((a) => a.tagId)),
          removed: await names(removed.map((r) => r.tagId)),
          ...extra,
        },
      );
    }
  }

  // ---- Comments (VIS-018) -----------------------------------------------------------------------

  private async presentComments(
    tx: Transaction,
    tenant: TenantContext,
    rows: ProjectComment[],
  ): Promise<Comment[]> {
    const authorIds = [...new Set(rows.map((r) => r.authorUserId))];
    const people =
      authorIds.length === 0
        ? []
        : await tx
            .select({ id: users.id, name: users.name })
            .from(users)
            .where(inArray(users.id, authorIds));
    return rows.map((c) => ({
      id: c.id,
      projectId: c.projectId,
      mediaId: c.assetId,
      body: c.body,
      anchor:
        c.anchorX !== null && c.anchorY !== null
          ? { x: Number(c.anchorX), y: Number(c.anchorY) }
          : null,
      author: { id: c.authorUserId, name: people.find((p) => p.id === c.authorUserId)?.name ?? '' },
      fromCollaborator: c.authorCollaboratorId !== null,
      annotationRevision: c.annotationRevision,
      createdAt: c.createdAt.toISOString(),
      withdrawnAt: c.withdrawnAt?.toISOString() ?? null,
      canWithdraw:
        !c.withdrawnAt &&
        (c.authorUserId === tenant.userId || tenant.permissions.has('media.manage')),
    }));
  }

  comments(
    tenant: TenantContext,
    projectId: string,
    query: CommentListQuery,
  ): Promise<{ data: Comment[] }> {
    return this.tx(tenant, async (tx) => {
      await this.project(tx, tenant, projectId);
      const rows = await tx
        .select()
        .from(projectComments)
        .where(
          and(
            eq(projectComments.organizationId, tenant.organizationId),
            eq(projectComments.projectId, projectId),
            query.mediaId ? eq(projectComments.assetId, query.mediaId) : undefined,
          ),
        )
        .orderBy(asc(projectComments.id))
        .limit(500);
      return { data: await this.presentComments(tx, tenant, rows) };
    });
  }

  comment(tenant: TenantContext, projectId: string, input: CreateCommentInput): Promise<Comment> {
    return this.tx(tenant, (tx) => this.commentIn(tx, tenant, projectId, input));
  }

  /** Adds a comment inside the caller's transaction (also used by field notes, TEC-003). */
  async commentIn(
    tx: Transaction,
    tenant: TenantContext,
    projectId: string,
    input: CreateCommentInput,
  ): Promise<Comment> {
    const org = tenant.organizationId;
    const project = await this.project(tx, tenant, projectId);
    if (project.archivedAt) throw archived();
    let fileName: string | undefined;
    let collaboratorsSeeIt = false;
    if (input.mediaId) {
      const [asset] = await tx
        .select({
          name: mediaAssets.originalFilename,
          status: mediaAssets.status,
          kind: mediaAssets.kind,
          archivedAt: mediaAssets.archivedAt,
        })
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.organizationId, org),
            eq(mediaAssets.id, input.mediaId),
            eq(mediaAssets.projectId, projectId),
          ),
        );
      if (!asset || asset.status === 'uploading') {
        throw invalid('body.mediaId', 'invalid_media', 'Choose a photo or file in this project');
      }
      fileName = asset.name;
      // Outside collaborators see the comments on live, ready photos only (VIS-020).
      collaboratorsSeeIt = asset.kind === 'photo' && asset.status === 'ready' && !asset.archivedAt;
    } else if (input.anchor) {
      throw invalid('body.anchor', 'anchor_without_media', 'Only a photo comment can mark a point');
    }
    // A pinned comment remembers the markup it was made against (C.5.3).
    const [markup] =
      input.mediaId && input.anchor
        ? await tx
            .select({ n: sql<number | null>`max(${mediaAnnotationRevisions.revision})::int` })
            .from(mediaAnnotationRevisions)
            .where(
              and(
                eq(mediaAnnotationRevisions.organizationId, org),
                eq(mediaAnnotationRevisions.assetId, input.mediaId),
              ),
            )
        : [];
    const [row] = await tx
      .insert(projectComments)
      .values({
        organizationId: org,
        projectId,
        assetId: input.mediaId,
        body: input.body,
        anchorX: input.anchor ? input.anchor.x.toFixed(4) : null,
        anchorY: input.anchor ? input.anchor.y.toFixed(4) : null,
        annotationRevision: markup?.n ?? null,
        authorUserId: tenant.userId,
      })
      .returning();
    await this.audit(
      tx,
      tenant,
      'comment.created',
      { type: 'comment', id: row!.id },
      {
        projectId,
        mediaId: input.mediaId,
        ...(fileName ? { fileName } : {}),
        excerpt: input.body.length > 120 ? `${input.body.slice(0, 119)}…` : input.body,
      },
    );
    if (collaboratorsSeeIt) {
      await noticeCollaboratorsOfTeamComment(tx, {
        organizationId: org,
        projectId,
        authorUserId: tenant.userId,
        publicUrl: this.config.publicUrl,
      });
    }
    return (await this.presentComments(tx, tenant, [row!]))[0]!;
  }

  withdrawComment(tenant: TenantContext, id: string): Promise<Comment> {
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const [found] = await tx
        .select({ comment: projectComments })
        .from(projectComments)
        .innerJoin(workProjects, eq(workProjects.id, projectComments.projectId))
        .where(
          and(
            eq(projectComments.organizationId, org),
            eq(projectComments.id, id),
            this.visibility(tenant),
          ),
        )
        .for('update', { of: projectComments });
      if (!found) throw commentNotFound();
      let c = found.comment;
      if (!c.withdrawnAt) {
        if (c.authorUserId !== tenant.userId && !tenant.permissions.has('media.manage')) {
          throw new ApiError(403, 'forbidden', 'You can only withdraw your own comments.');
        }
        [c] = (await tx
          .update(projectComments)
          .set({ body: '', withdrawnAt: sql`now()` })
          .where(and(eq(projectComments.organizationId, org), eq(projectComments.id, id)))
          .returning()) as [ProjectComment];
        await this.audit(
          tx,
          tenant,
          'comment.withdrawn',
          { type: 'comment', id },
          { projectId: c.projectId, mediaId: c.assetId },
        );
      }
      return (await this.presentComments(tx, tenant, [c]))[0]!;
    });
  }
}
