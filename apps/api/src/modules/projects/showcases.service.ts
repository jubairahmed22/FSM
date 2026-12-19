import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type {
  AddShowcaseItemInput,
  CreateShowcaseInput,
  PublicShowcase,
  RecordShowcaseConsentInput,
  Showcase,
  ShowcaseItem,
  ShowcaseListQuery,
  ShowcaseSummary,
  UpdateShowcaseInput,
  UpdateShowcaseItemInput,
} from '@fsm/contracts';
import {
  SHOWCASE_MAX_ITEMS,
  SHOWCASE_REFUSAL_MESSAGES,
  showcasePlace,
  showcasePublishRefusal,
} from '@fsm/domain';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  jobs,
  mediaAssets,
  mediaComparisons,
  mediaRedactions,
  mediaVariants,
  organizationSettings,
  organizations,
  recordAuditEvent,
  serviceLocations,
  showcaseItems,
  showcases,
  sql,
  users,
  withTenant,
  workProjects,
  type DatabaseHandle,
  type Transaction,
} from '@fsm/database';
import { ApiError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { DATABASE } from '../../database/database.module.js';
import { ObjectStorage, STORAGE } from '../../storage/storage.js';
import { exportMarkup } from './export-markup.js';
import { ProjectsService } from './projects.service.js';

const VIEW_URL_SECONDS = 15 * 60;

const showcaseNotFound = () => new ApiError(404, 'showcase_not_found', 'Showcase not found.');
const itemNotFound = () =>
  new ApiError(404, 'item_not_found', 'That item is not in this showcase.');
const pageNotFound = () =>
  new ApiError(
    404,
    'showcase_not_found',
    'This page is not available. It may have been taken down.',
  );
const conflict = () =>
  new ApiError(
    409,
    'edit_conflict',
    'Someone else changed this while you were editing. Reload to see their changes.',
  );
const publishOnly = () =>
  new ApiError(403, 'forbidden', 'Only people who can publish showcases can do that.');

type ShowcaseRow = typeof showcases.$inferSelect;
type ItemRow = typeof showcaseItems.$inferSelect;
type AssetFacts = {
  id: string;
  projectId: string;
  kind: string;
  status: string;
  archivedAt: Date | null;
  width: number | null;
  height: number | null;
  previewKey: string | null;
};

const publicPath = (token: string) => `/showcase/${token}`;

/**
 * VIS-029 / C.5.9: curated public pages of a project's photos. Anyone with `showcase.manage`
 * drafts them; people with `showcase.publish` record consent, approve each item and publish.
 * Only approved items are ever public, shown through the blurred copy frozen at approval.
 */
@Injectable()
export class ShowcasesService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(STORAGE) private readonly storage: ObjectStorage,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
  ) {}

  private audit(
    tx: Transaction,
    tenant: TenantContext,
    action: string,
    id: string,
    metadata: Record<string, unknown>,
  ) {
    return recordAuditEvent(tx, {
      organizationId: tenant.organizationId,
      actor: { type: 'user', userId: tenant.userId },
      action,
      entityType: 'showcase',
      entityId: id,
      request: currentRequestContext(),
      metadata,
    });
  }

  // ---- Loading -------------------------------------------------------------------------------

  /** A showcase whose project the caller can see; optionally locked. */
  private async showcase(tx: Transaction, tenant: TenantContext, id: string, lock = false) {
    const query = tx
      .select({ showcase: showcases })
      .from(showcases)
      .innerJoin(
        workProjects,
        and(
          eq(workProjects.organizationId, showcases.organizationId),
          eq(workProjects.id, showcases.projectId),
        ),
      )
      .where(
        and(
          eq(showcases.organizationId, tenant.organizationId),
          eq(showcases.id, id),
          this.projects.visibility(tenant),
        ),
      );
    const [row] = lock ? await query.for('update', { of: showcases }) : await query;
    if (!row) throw showcaseNotFound();
    return row.showcase;
  }

  private async items(tx: Transaction, org: string, showcaseId: string) {
    return tx
      .select()
      .from(showcaseItems)
      .where(and(eq(showcaseItems.organizationId, org), eq(showcaseItems.showcaseId, showcaseId)))
      .orderBy(asc(showcaseItems.position), asc(showcaseItems.createdAt));
  }

  private async assets(tx: Transaction, org: string, ids: string[]) {
    if (ids.length === 0) return new Map<string, AssetFacts>();
    const rows = await tx
      .select({
        id: mediaAssets.id,
        projectId: mediaAssets.projectId,
        kind: mediaAssets.kind,
        status: mediaAssets.status,
        archivedAt: mediaAssets.archivedAt,
        width: mediaAssets.width,
        height: mediaAssets.height,
        previewKey: mediaVariants.objectKey,
      })
      .from(mediaAssets)
      .leftJoin(
        mediaVariants,
        and(
          eq(mediaVariants.organizationId, mediaAssets.organizationId),
          eq(mediaVariants.assetId, mediaAssets.id),
          eq(mediaVariants.purpose, 'preview'),
        ),
      )
      .where(and(eq(mediaAssets.organizationId, org), inArray(mediaAssets.id, ids)));
    return new Map(rows.map((r) => [r.id, r]));
  }

  /** Frozen blurred copies that are ready, keyed by asset and revision. */
  private async frozenCopies(tx: Transaction, org: string, items: ItemRow[]) {
    const wanted = items.flatMap((i) => [
      ...(i.redactionRevision !== null ? [[i.assetId, i.redactionRevision] as const] : []),
      ...(i.pairedAssetId && i.pairedRedactionRevision !== null
        ? [[i.pairedAssetId, i.pairedRedactionRevision] as const]
        : []),
    ]);
    const copies = new Map<string, string>();
    if (wanted.length === 0) return copies;
    const rows = await tx
      .select({
        assetId: mediaRedactions.assetId,
        revision: mediaRedactions.revision,
        key: mediaRedactions.objectKey,
      })
      .from(mediaRedactions)
      .where(
        and(
          eq(mediaRedactions.organizationId, org),
          inArray(
            mediaRedactions.assetId,
            wanted.map(([a]) => a),
          ),
          eq(mediaRedactions.status, 'ready'),
        ),
      );
    for (const r of rows) copies.set(`${r.assetId}:${r.revision}`, r.key);
    return copies;
  }

  /**
   * The image the public sees for one photo of an item, or null when it cannot be shown: the
   * photo is archived or not ready, or its frozen blurred copy is missing.
   */
  private publicKey(
    asset: AssetFacts | undefined,
    revision: number | null,
    copies: Map<string, string>,
  ): string | null {
    if (!asset || asset.status !== 'ready' || asset.archivedAt || !asset.previewKey) return null;
    if (revision === null) return asset.previewKey;
    return copies.get(`${asset.id}:${revision}`) ?? null;
  }

  private itemShowable(
    item: ItemRow,
    assets: Map<string, AssetFacts>,
    copies: Map<string, string>,
  ): boolean {
    return (
      this.publicKey(assets.get(item.assetId), item.redactionRevision, copies) !== null &&
      (item.pairedAssetId === null ||
        this.publicKey(assets.get(item.pairedAssetId), item.pairedRedactionRevision, copies) !==
          null)
    );
  }

  private async detail(
    tx: Transaction,
    tenant: TenantContext,
    row: ShowcaseRow,
  ): Promise<Showcase> {
    const org = tenant.organizationId;
    const [facts] = await tx
      .select({
        projectName: workProjects.name,
        jobStatus: jobs.status,
        city: serviceLocations.city,
        region: serviceLocations.region,
      })
      .from(workProjects)
      .leftJoin(
        jobs,
        and(eq(jobs.organizationId, workProjects.organizationId), eq(jobs.id, workProjects.jobId)),
      )
      .leftJoin(
        serviceLocations,
        and(
          eq(serviceLocations.organizationId, workProjects.organizationId),
          eq(serviceLocations.id, workProjects.serviceLocationId),
        ),
      )
      .where(and(eq(workProjects.organizationId, org), eq(workProjects.id, row.projectId)));
    const items = await this.items(tx, org, row.id);
    const assetIds = items.flatMap((i) => [
      i.assetId,
      ...(i.pairedAssetId ? [i.pairedAssetId] : []),
    ]);
    const assets = await this.assets(tx, org, assetIds);
    const copies = await this.frozenCopies(tx, org, items);
    const latest = await exportMarkup(tx, org, assetIds);
    const people = new Map<string, string>();
    const personIds = [
      ...new Set(
        [...items.map((i) => i.approvedByUserId), row.consentRecordedByUserId].filter(
          (v): v is string => v !== null,
        ),
      ),
    ];
    if (personIds.length) {
      for (const u of await tx
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, personIds))) {
        people.set(u.id, u.name);
      }
    }
    const person = (id: string | null) =>
      id ? { id, name: people.get(id) ?? 'Former member' } : null;
    const photo = async (assetId: string, approved: boolean, revision: number | null) => {
      const a = assets.get(assetId);
      // Approved photos are checked against their frozen copy; others against the latest markup.
      const redaction = latest.get(assetId)?.redaction ?? null;
      const ready = approved
        ? this.publicKey(a, revision, copies) !== null
        : !!a &&
          a.status === 'ready' &&
          !a.archivedAt &&
          !!a.previewKey &&
          redaction?.status !== 'pending' &&
          redaction?.status !== 'failed';
      return {
        mediaId: assetId,
        thumbnailUrl: a?.previewKey
          ? await this.storage.presignDownload(a.previewKey, VIEW_URL_SECONDS)
          : null,
        ready,
      };
    };
    const presented: ShowcaseItem[] = await Promise.all(
      items.map(async (i) => {
        const approved = i.approvedAt !== null;
        return {
          id: i.id,
          kind: i.kind,
          photo: await photo(i.assetId, approved, i.redactionRevision),
          pairedPhoto: i.pairedAssetId
            ? await photo(i.pairedAssetId, approved, i.pairedRedactionRevision)
            : null,
          comparisonId: i.comparisonId,
          caption: i.caption,
          position: i.position,
          approvedBy: person(i.approvedByUserId),
          approvedAt: i.approvedAt?.toISOString() ?? null,
        };
      }),
    );
    const approved = items.filter((i) => i.approvedAt !== null);
    const refusal = showcasePublishRefusal({
      archived: row.archivedAt !== null,
      consent: row.consentStatus,
      jobStatus: facts?.jobStatus ?? null,
      approvedItems: approved.length,
      approvedItemsNotReady: approved.filter((i) => !this.itemShowable(i, assets, copies)).length,
    });
    return {
      ...this.summary(row, facts?.projectName ?? '', items),
      description: row.description,
      serviceCategory: row.serviceCategory,
      locationDisplay: row.locationDisplay,
      place: showcasePlace(
        row.locationDisplay,
        facts ? { city: facts.city, region: facts.region } : null,
      ),
      indexable: row.indexable,
      consent: {
        status: row.consentStatus,
        method: row.consentMethod,
        note: row.consentNote,
        recordedAt: row.consentRecordedAt?.toISOString() ?? null,
        recordedBy: person(row.consentRecordedByUserId),
      },
      publishBlocker: refusal ? SHOWCASE_REFUSAL_MESSAGES[refusal] : null,
      items: presented,
    };
  }

  private summary(
    row: ShowcaseRow,
    projectName: string,
    items: { approvedAt: Date | null }[],
  ): ShowcaseSummary {
    return {
      id: row.id,
      title: row.title,
      project: { id: row.projectId, name: projectName },
      status: row.status,
      consentStatus: row.consentStatus,
      itemCount: items.length,
      approvedCount: items.filter((i) => i.approvedAt !== null).length,
      publicPath: publicPath(row.publicToken),
      inPortfolio: row.inPortfolio,
      publishedAt: row.publishedAt?.toISOString() ?? null,
      archived: row.archivedAt !== null,
      updatedAt: row.updatedAt.toISOString(),
      version: row.version,
    };
  }

  /** Bumps the version so open editors see that something changed. */
  private async touch(tx: Transaction, row: ShowcaseRow, patch: Partial<ShowcaseRow> = {}) {
    const [updated] = await tx
      .update(showcases)
      .set({ ...patch, version: sql`${showcases.version} + 1` })
      .where(and(eq(showcases.organizationId, row.organizationId), eq(showcases.id, row.id)))
      .returning();
    return updated!;
  }

  /** A published showcase with nothing left to show comes down rather than showing nothing. */
  private async settle(tx: Transaction, tenant: TenantContext, row: ShowcaseRow) {
    if (row.status !== 'published') return row;
    const items = (await this.items(tx, row.organizationId, row.id)).filter((i) => i.approvedAt);
    const assets = await this.assets(
      tx,
      row.organizationId,
      items.flatMap((i) => [i.assetId, ...(i.pairedAssetId ? [i.pairedAssetId] : [])]),
    );
    const copies = await this.frozenCopies(tx, row.organizationId, items);
    if (items.some((i) => this.itemShowable(i, assets, copies))) return row;
    await this.audit(tx, tenant, 'showcase.unpublished', row.id, { reason: 'no_approved_items' });
    return this.touch(tx, row, { status: 'draft', publishedAt: null, publishedByUserId: null });
  }

  // ---- Office --------------------------------------------------------------------------------

  list(tenant: TenantContext, query: ShowcaseListQuery): Promise<{ data: ShowcaseSummary[] }> {
    return this.projects.tx(tenant, async (tx) => {
      const rows = await tx
        .select({ showcase: showcases, projectName: workProjects.name })
        .from(showcases)
        .innerJoin(
          workProjects,
          and(
            eq(workProjects.organizationId, showcases.organizationId),
            eq(workProjects.id, showcases.projectId),
          ),
        )
        .where(
          and(
            eq(showcases.organizationId, tenant.organizationId),
            this.projects.visibility(tenant),
            query.projectId ? eq(showcases.projectId, query.projectId) : undefined,
            query.state === 'active'
              ? isNull(showcases.archivedAt)
              : query.state === 'archived'
                ? isNotNull(showcases.archivedAt)
                : undefined,
          ),
        )
        .orderBy(desc(showcases.updatedAt));
      const ids = rows.map((r) => r.showcase.id);
      const counts = ids.length
        ? await tx
            .select({ showcaseId: showcaseItems.showcaseId, approvedAt: showcaseItems.approvedAt })
            .from(showcaseItems)
            .where(
              and(
                eq(showcaseItems.organizationId, tenant.organizationId),
                inArray(showcaseItems.showcaseId, ids),
              ),
            )
        : [];
      return {
        data: rows.map((r) =>
          this.summary(
            r.showcase,
            r.projectName,
            counts.filter((c) => c.showcaseId === r.showcase.id),
          ),
        ),
      };
    });
  }

  get(tenant: TenantContext, id: string): Promise<Showcase> {
    return this.projects.tx(tenant, async (tx) =>
      this.detail(tx, tenant, await this.showcase(tx, tenant, id)),
    );
  }

  create(tenant: TenantContext, input: CreateShowcaseInput): Promise<Showcase> {
    return this.projects.tx(tenant, async (tx) => {
      const project = await this.projects.project(tx, tenant, input.projectId);
      if (project.archivedAt) {
        throw new ApiError(409, 'project_archived', 'Restore the project before showcasing it.');
      }
      const [row] = await tx
        .insert(showcases)
        .values({
          organizationId: tenant.organizationId,
          projectId: project.id,
          title: input.title,
          description: input.description,
          serviceCategory: input.serviceCategory,
          locationDisplay: input.locationDisplay,
          publicToken: randomBytes(18).toString('base64url'),
          createdByUserId: tenant.userId,
        })
        .returning();
      await this.audit(tx, tenant, 'showcase.created', row!.id, {
        projectId: project.id,
        title: input.title,
      });
      return this.detail(tx, tenant, row!);
    });
  }

  update(tenant: TenantContext, id: string, input: UpdateShowcaseInput): Promise<Showcase> {
    return this.projects.tx(tenant, async (tx) => {
      const row = await this.showcase(tx, tenant, id, true);
      if (row.version !== input.version) throw conflict();
      const { version: _v, archived, ...fields } = input;
      const publishChoice =
        (fields.indexable !== undefined && fields.indexable !== row.indexable) ||
        (fields.inPortfolio !== undefined && fields.inPortfolio !== row.inPortfolio);
      if (publishChoice && !tenant.permissions.has('showcase.publish')) throw publishOnly();
      const patch: Partial<ShowcaseRow> = { ...fields };
      const changed = Object.keys(fields).filter(
        (k) => fields[k as keyof typeof fields] !== row[k as keyof ShowcaseRow],
      );
      if (archived !== undefined && archived !== (row.archivedAt !== null)) {
        patch.archivedAt = archived ? new Date() : null;
        if (archived && row.status === 'published') {
          patch.status = 'draft';
          patch.publishedAt = null;
          patch.publishedByUserId = null;
          await this.audit(tx, tenant, 'showcase.unpublished', row.id, { reason: 'archived' });
        }
      }
      const updated = await this.touch(tx, row, patch);
      if (archived !== undefined && archived !== (row.archivedAt !== null)) {
        await this.audit(tx, tenant, archived ? 'showcase.archived' : 'showcase.restored', row.id, {
          title: updated.title,
        });
      }
      if (changed.length) {
        await this.audit(tx, tenant, 'showcase.updated', row.id, {
          changed,
          ...(changed.includes('indexable') ? { indexable: updated.indexable } : {}),
          ...(changed.includes('inPortfolio') ? { inPortfolio: updated.inPortfolio } : {}),
          ...(changed.includes('locationDisplay')
            ? { locationDisplay: updated.locationDisplay }
            : {}),
        });
      }
      return this.detail(tx, tenant, updated);
    });
  }

  recordConsent(
    tenant: TenantContext,
    id: string,
    input: RecordShowcaseConsentInput,
  ): Promise<Showcase> {
    return this.projects.tx(tenant, async (tx) => {
      const row = await this.showcase(tx, tenant, id, true);
      if (row.version !== input.version) throw conflict();
      const patch: Partial<ShowcaseRow> = {
        consentStatus: input.status,
        consentMethod: input.method,
        consentNote: input.note,
        consentRecordedAt: new Date(),
        consentRecordedByUserId: tenant.userId,
      };
      const takenDown = input.status !== 'granted' && row.status === 'published';
      if (takenDown) {
        patch.status = 'draft';
        patch.publishedAt = null;
        patch.publishedByUserId = null;
      }
      const updated = await this.touch(tx, row, patch);
      await this.audit(tx, tenant, 'showcase.consent_recorded', row.id, {
        from: row.consentStatus,
        to: input.status,
        method: input.method,
        note: input.note,
      });
      if (takenDown) {
        await this.audit(tx, tenant, 'showcase.unpublished', row.id, {
          reason: `consent_${input.status}`,
        });
      }
      return this.detail(tx, tenant, updated);
    });
  }

  addItem(tenant: TenantContext, id: string, input: AddShowcaseItemInput): Promise<Showcase> {
    return this.projects.tx(tenant, async (tx) => {
      const row = await this.showcase(tx, tenant, id, true);
      if (row.archivedAt)
        throw new ApiError(409, 'showcase_archived', 'Restore this showcase first.');
      const items = await this.items(tx, tenant.organizationId, row.id);
      if (items.length >= SHOWCASE_MAX_ITEMS) {
        throw new ApiError(
          409,
          'too_many_items',
          `A showcase holds up to ${SHOWCASE_MAX_ITEMS} items.`,
        );
      }
      let values: {
        kind: 'photo' | 'pair';
        assetId: string;
        pairedAssetId: string | null;
        comparisonId: string | null;
      };
      if (input.comparisonId) {
        const [pair] = await tx
          .select()
          .from(mediaComparisons)
          .where(
            and(
              eq(mediaComparisons.organizationId, tenant.organizationId),
              eq(mediaComparisons.id, input.comparisonId),
              eq(mediaComparisons.projectId, row.projectId),
              isNull(mediaComparisons.archivedAt),
            ),
          );
        if (!pair)
          throw new ApiError(
            404,
            'comparison_not_found',
            'Choose a before/after pair of this project.',
          );
        values = {
          kind: 'pair',
          assetId: pair.beforeAssetId,
          pairedAssetId: pair.afterAssetId,
          comparisonId: pair.id,
        };
      } else {
        values = {
          kind: 'photo',
          assetId: input.mediaId!,
          pairedAssetId: null,
          comparisonId: null,
        };
      }
      const assets = await this.assets(tx, tenant.organizationId, [
        values.assetId,
        ...(values.pairedAssetId ? [values.pairedAssetId] : []),
      ]);
      for (const assetId of [values.assetId, values.pairedAssetId]) {
        if (!assetId) continue;
        const a = assets.get(assetId);
        if (
          !a ||
          a.projectId !== row.projectId ||
          a.kind !== 'photo' ||
          a.status !== 'ready' ||
          a.archivedAt
        ) {
          throw new ApiError(404, 'media_not_found', 'Choose a ready photo of this project.');
        }
      }
      if (
        items.some((i) =>
          values.comparisonId
            ? i.comparisonId === values.comparisonId
            : i.kind === 'photo' && i.assetId === values.assetId,
        )
      ) {
        throw new ApiError(409, 'already_in_showcase', 'That is already in this showcase.');
      }
      const [item] = await tx
        .insert(showcaseItems)
        .values({
          organizationId: tenant.organizationId,
          showcaseId: row.id,
          ...values,
          caption: input.caption,
          position: items.length,
          addedByUserId: tenant.userId,
        })
        .returning();
      await this.audit(tx, tenant, 'showcase.item_added', row.id, {
        itemId: item!.id,
        kind: values.kind,
        mediaId: values.assetId,
        comparisonId: values.comparisonId,
      });
      return this.detail(tx, tenant, await this.touch(tx, row));
    });
  }

  private async item(tx: Transaction, org: string, showcaseId: string, itemId: string) {
    const [item] = await tx
      .select()
      .from(showcaseItems)
      .where(
        and(
          eq(showcaseItems.organizationId, org),
          eq(showcaseItems.showcaseId, showcaseId),
          eq(showcaseItems.id, itemId),
        ),
      );
    if (!item) throw itemNotFound();
    return item;
  }

  updateItem(
    tenant: TenantContext,
    id: string,
    itemId: string,
    input: UpdateShowcaseItemInput,
  ): Promise<Showcase> {
    return this.projects.tx(tenant, async (tx) => {
      const row = await this.showcase(tx, tenant, id, true);
      const item = await this.item(tx, tenant.organizationId, row.id, itemId);
      const canPublish = tenant.permissions.has('showcase.publish');
      if (input.approved !== undefined && !canPublish) throw publishOnly();
      const patch: Partial<ItemRow> = {};
      const captionChanged = input.caption !== undefined && input.caption !== item.caption;
      if (captionChanged) {
        patch.caption = input.caption!;
        // Public words need a publisher's eye: an edit by anyone else needs approving again.
        if (!canPublish && item.approvedAt) {
          patch.approvedAt = null;
          patch.approvedByUserId = null;
          patch.redactionRevision = null;
          patch.pairedRedactionRevision = null;
        }
      }
      if (input.approved === true && (!item.approvedAt || captionChanged)) {
        if (row.archivedAt)
          throw new ApiError(409, 'showcase_archived', 'Restore this showcase first.');
        const ids = [item.assetId, ...(item.pairedAssetId ? [item.pairedAssetId] : [])];
        const assets = await this.assets(tx, tenant.organizationId, ids);
        const markup = await exportMarkup(tx, tenant.organizationId, ids);
        for (const assetId of ids) {
          const a = assets.get(assetId);
          if (!a || a.status !== 'ready' || a.archivedAt || !a.previewKey) {
            throw new ApiError(
              409,
              'item_not_ready',
              'This photo was archived or is not ready. Remove it instead.',
            );
          }
          const redaction = markup.get(assetId)?.redaction;
          if (redaction && redaction.status !== 'ready') {
            throw new ApiError(
              409,
              'redaction_not_ready',
              redaction.status === 'pending'
                ? 'A blurred copy of this photo is still being made. Try again in a moment.'
                : 'The blurred copy of this photo could not be made. Save its markup again.',
            );
          }
        }
        patch.approvedAt = new Date();
        patch.approvedByUserId = tenant.userId;
        patch.redactionRevision = markup.get(item.assetId)?.redaction?.revision ?? null;
        patch.pairedRedactionRevision = item.pairedAssetId
          ? (markup.get(item.pairedAssetId)?.redaction?.revision ?? null)
          : null;
      } else if (input.approved === false && item.approvedAt) {
        patch.approvedAt = null;
        patch.approvedByUserId = null;
        patch.redactionRevision = null;
        patch.pairedRedactionRevision = null;
      }
      if (Object.keys(patch).length) {
        await tx
          .update(showcaseItems)
          .set(patch)
          .where(
            and(
              eq(showcaseItems.organizationId, tenant.organizationId),
              eq(showcaseItems.id, item.id),
            ),
          );
      }
      if (input.position !== undefined) {
        const items = await this.items(tx, tenant.organizationId, row.id);
        const order = items.filter((i) => i.id !== item.id);
        order.splice(Math.min(input.position, order.length), 0, item);
        for (const [index, i] of order.entries()) {
          if (i.position !== index) {
            await tx
              .update(showcaseItems)
              .set({ position: index })
              .where(
                and(
                  eq(showcaseItems.organizationId, tenant.organizationId),
                  eq(showcaseItems.id, i.id),
                ),
              );
          }
        }
      }
      if (captionChanged) {
        await this.audit(tx, tenant, 'showcase.item_caption_changed', row.id, {
          itemId: item.id,
          from: item.caption,
          to: input.caption,
          approvalCleared: 'approvedAt' in patch && patch.approvedAt === null,
        });
      }
      if (patch.approvedAt && patch.approvedAt !== item.approvedAt) {
        await this.audit(tx, tenant, 'showcase.item_approved', row.id, {
          itemId: item.id,
          mediaId: item.assetId,
          comparisonId: item.comparisonId,
        });
      } else if (input.approved === false && item.approvedAt) {
        await this.audit(tx, tenant, 'showcase.item_unapproved', row.id, { itemId: item.id });
      }
      const touched = await this.touch(tx, row);
      return this.detail(tx, tenant, await this.settle(tx, tenant, touched));
    });
  }

  removeItem(tenant: TenantContext, id: string, itemId: string): Promise<Showcase> {
    return this.projects.tx(tenant, async (tx) => {
      const row = await this.showcase(tx, tenant, id, true);
      const item = await this.item(tx, tenant.organizationId, row.id, itemId);
      await tx
        .delete(showcaseItems)
        .where(
          and(
            eq(showcaseItems.organizationId, tenant.organizationId),
            eq(showcaseItems.id, item.id),
          ),
        );
      const rest = await this.items(tx, tenant.organizationId, row.id);
      for (const [index, i] of rest.entries()) {
        if (i.position !== index) {
          await tx
            .update(showcaseItems)
            .set({ position: index })
            .where(
              and(
                eq(showcaseItems.organizationId, tenant.organizationId),
                eq(showcaseItems.id, i.id),
              ),
            );
        }
      }
      await this.audit(tx, tenant, 'showcase.item_removed', row.id, {
        itemId: item.id,
        mediaId: item.assetId,
        comparisonId: item.comparisonId,
        wasApproved: item.approvedAt !== null,
      });
      const touched = await this.touch(tx, row);
      return this.detail(tx, tenant, await this.settle(tx, tenant, touched));
    });
  }

  publish(tenant: TenantContext, id: string, version: number): Promise<Showcase> {
    return this.projects.tx(tenant, async (tx) => {
      const row = await this.showcase(tx, tenant, id, true);
      if (row.version !== version) throw conflict();
      const current = await this.detail(tx, tenant, row);
      if (current.publishBlocker) {
        throw new ApiError(409, 'cannot_publish', current.publishBlocker);
      }
      if (row.status === 'published') return current;
      const updated = await this.touch(tx, row, {
        status: 'published',
        publishedAt: new Date(),
        publishedByUserId: tenant.userId,
      });
      await this.audit(tx, tenant, 'showcase.published', row.id, {
        approvedItems: current.approvedCount,
        indexable: row.indexable,
        locationDisplay: row.locationDisplay,
      });
      return this.detail(tx, tenant, updated);
    });
  }

  unpublish(tenant: TenantContext, id: string, version: number): Promise<Showcase> {
    return this.projects.tx(tenant, async (tx) => {
      const row = await this.showcase(tx, tenant, id, true);
      if (row.version !== version) throw conflict();
      if (row.status !== 'published') return this.detail(tx, tenant, row);
      const updated = await this.touch(tx, row, {
        status: 'draft',
        publishedAt: null,
        publishedByUserId: null,
      });
      await this.audit(tx, tenant, 'showcase.unpublished', row.id, { reason: 'manual' });
      return this.detail(tx, tenant, updated);
    });
  }

  // ---- Public --------------------------------------------------------------------------------

  /**
   * Portfolio cards for published showcases, in the order given: the first showable item's
   * image (its frozen blurred copy where blurred) as the cover, and the number of photos shown.
   * Showcases with nothing showable are left out, as their own page would not be served.
   * Runs inside the organization's tenant scope.
   */
  async publicCards(tx: Transaction, org: string, rows: ShowcaseRow[]) {
    const ids = rows.map((r) => r.id);
    if (ids.length === 0) return [];
    const allItems = await tx
      .select()
      .from(showcaseItems)
      .where(
        and(
          eq(showcaseItems.organizationId, org),
          inArray(showcaseItems.showcaseId, ids),
          isNotNull(showcaseItems.approvedAt),
        ),
      )
      .orderBy(asc(showcaseItems.position), asc(showcaseItems.createdAt));
    const assets = await this.assets(
      tx,
      org,
      allItems.flatMap((i) => [i.assetId, ...(i.pairedAssetId ? [i.pairedAssetId] : [])]),
    );
    const copies = await this.frozenCopies(tx, org, allItems);
    const cards = [];
    for (const row of rows) {
      const shown = allItems
        .filter((i) => i.showcaseId === row.id)
        .filter((i) => this.itemShowable(i, assets, copies));
      const first = shown[0];
      if (!first) continue;
      // A pair's cover is its "after" photo: the finished work.
      const [assetId, revision] = first.pairedAssetId
        ? [first.pairedAssetId, first.pairedRedactionRevision]
        : [first.assetId, first.redactionRevision];
      const asset = assets.get(assetId)!;
      cards.push({
        showcase: row,
        cover: {
          url: await this.storage.presignDownload(
            this.publicKey(asset, revision, copies)!,
            VIEW_URL_SECONDS,
          ),
          width: asset.width,
          height: asset.height,
        },
        photoCount: shown.reduce((n, i) => n + (i.pairedAssetId ? 2 : 1), 0),
        path: publicPath(row.publicToken),
      });
    }
    return cards;
  }

  /** The business as shown on public pages: name, logo (if stored) and contact details. */
  async publicBusiness(tx: Transaction, org: string) {
    const [business] = await tx
      .select({
        name: organizations.displayName,
        email: organizationSettings.contactEmail,
        phone: organizationSettings.contactPhone,
        logoKey: organizationSettings.logoKey,
      })
      .from(organizations)
      .innerJoin(organizationSettings, eq(organizationSettings.organizationId, organizations.id))
      .where(eq(organizations.id, org));
    const logoUrl =
      business!.logoKey && (await this.storage.head(business!.logoKey))
        ? await this.storage.presignDownload(business!.logoKey, VIEW_URL_SECONDS)
        : null;
    return {
      name: business!.name,
      logoUrl,
      email: business!.email ?? null,
      phone: business!.phone ?? null,
    };
  }

  async publicView(token: string): Promise<PublicShowcase> {
    const lookup = await this.database.db.execute<{ organization_id: string; showcase_id: string }>(
      sql`select * from showcase_lookup(${token})`,
    );
    const found = lookup.rows[0];
    if (!found) throw pageNotFound();
    const org = found.organization_id;
    return withTenant(this.database.db, { organizationId: org }, async (tx) => {
      const [row] = await tx
        .select({
          showcase: showcases,
          city: serviceLocations.city,
          region: serviceLocations.region,
        })
        .from(showcases)
        .innerJoin(
          workProjects,
          and(
            eq(workProjects.organizationId, showcases.organizationId),
            eq(workProjects.id, showcases.projectId),
          ),
        )
        .leftJoin(
          serviceLocations,
          and(
            eq(serviceLocations.organizationId, workProjects.organizationId),
            eq(serviceLocations.id, workProjects.serviceLocationId),
          ),
        )
        .where(and(eq(showcases.organizationId, org), eq(showcases.id, found.showcase_id)));
      const s = row?.showcase;
      if (!s || s.status !== 'published' || s.consentStatus !== 'granted' || s.archivedAt) {
        throw pageNotFound();
      }
      const items = (await this.items(tx, org, s.id)).filter((i) => i.approvedAt !== null);
      const assets = await this.assets(
        tx,
        org,
        items.flatMap((i) => [i.assetId, ...(i.pairedAssetId ? [i.pairedAssetId] : [])]),
      );
      const copies = await this.frozenCopies(tx, org, items);
      const image = async (assetId: string, revision: number | null) => {
        const a = assets.get(assetId)!;
        const key = this.publicKey(a, revision, copies)!;
        return {
          url: await this.storage.presignDownload(key, VIEW_URL_SECONDS),
          width: a.width,
          height: a.height,
        };
      };
      const shown = items.filter((i) => this.itemShowable(i, assets, copies));
      // Photos archived since publishing drop off; a page with nothing left is not served.
      if (shown.length === 0) throw pageNotFound();
      const business = await this.publicBusiness(tx, org);
      return {
        title: s.title,
        description: s.description,
        serviceCategory: s.serviceCategory,
        place: showcasePlace(s.locationDisplay, { city: row!.city, region: row!.region }),
        indexable: s.indexable,
        publishedAt: s.publishedAt!.toISOString(),
        business,
        items: await Promise.all(
          shown.map(async (i) => ({
            kind: i.kind,
            caption: i.caption,
            image: await image(i.assetId, i.redactionRevision),
            pairedImage: i.pairedAssetId
              ? await image(i.pairedAssetId, i.pairedRedactionRevision)
              : null,
          })),
        ),
      };
    });
  }
}
