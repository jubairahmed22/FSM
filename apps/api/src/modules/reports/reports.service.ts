import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type {
  AddReportPhotosInput,
  AddReportPhotosResult,
  AnnotationObject,
  CreateReportInput,
  Report,
  ReportContent,
  ReportItemInput,
  ReportRevision,
  ReportRevisionSummary,
  ReportSignature,
  ReportSummary,
  SignReportRevisionInput,
  UpdateReportInput,
} from '@fsm/contracts';
import {
  REPORT_MAX_ITEMS,
  REPORT_SIGNATURE_CONSENT,
  reportRevisionActions,
  type ReportPdfStatus,
  type ReportRevisionState,
} from '@fsm/domain';
import {
  and,
  asc,
  customers,
  desc,
  enqueueOutboxEvent,
  eq,
  gt,
  inArray,
  isNull,
  jobs,
  mediaAssets,
  mediaComparisons,
  mediaVariants,
  organizations,
  organizationSettings,
  projectReports,
  recordAuditEvent,
  reportItems,
  reportRevisionMedia,
  reportRevisions,
  reportSignatures,
  serviceLocations,
  shareLinks,
  sql,
  users,
  type DatabaseHandle,
  type PostalAddress,
  type ProjectReport,
  type ReportRevision as ReportRevisionRow,
  type Transaction,
} from '@fsm/database';
import { ApiError, RequestValidationError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { DATABASE } from '../../database/database.module.js';
import { ObjectStorage, STORAGE } from '../../storage/storage.js';
import { loadWatermarkProfile } from '../settings/watermark.js';
import { exportMarkup, type ExportMarkup } from '../projects/export-markup.js';
import { ProjectsService } from '../projects/projects.service.js';

const VIEW_URL_SECONDS = 900;

type ReportPhoto = ReportContent['items'][number] extends infer I
  ? I extends { kind: 'photo'; photo: infer P }
    ? P
    : never
  : never;

/** A photo as frozen in a revision: the preview's storage key instead of a signed URL. */
export type StoredPhoto = Omit<ReportPhoto, 'imageUrl'> & { imageKey: string | null };

/**
 * What `report_revisions.content` holds: the customer-facing content with storage keys.
 * Revisions generated before formats were snapshotted have no date or time format.
 */
export type StoredReportContent = Omit<
  ReportContent,
  'business' | 'items' | 'dateFormat' | 'timeFormat' | 'watermark'
> & {
  /** Missing on revisions generated before watermarks (VIS-010). */
  watermark?: ReportContent['watermark'];
  dateFormat?: ReportContent['dateFormat'];
  timeFormat?: ReportContent['timeFormat'];
  business: Omit<ReportContent['business'], 'logoUrl'> & { logoKey: string | null };
  items: (
    | { kind: 'photo'; caption: string; photo: StoredPhoto }
    | { kind: 'comparison'; caption: string; before: StoredPhoto; after: StoredPhoto }
  )[];
};

/** Signs the keys of frozen content for a viewer; shared by staff and share-link views. */
export async function presentReportContent(
  storage: ObjectStorage,
  content: StoredReportContent,
): Promise<ReportContent> {
  const sign = (key: string | null) =>
    key ? storage.presignDownload(key, VIEW_URL_SECONDS) : Promise.resolve(null);
  const photo = async ({ imageKey, ...p }: StoredPhoto) => ({
    ...p,
    imageUrl: await sign(imageKey),
  });
  const { logoKey, ...business } = content.business;
  return {
    ...content,
    dateFormat: content.dateFormat ?? 'locale',
    timeFormat: content.timeFormat ?? 'locale',
    watermark: content.watermark ?? null,
    business: {
      ...business,
      logoUrl: logoKey && (await storage.head(logoKey)) ? await sign(logoKey) : null,
    },
    items: await Promise.all(
      content.items.map(async (item) =>
        item.kind === 'photo'
          ? { kind: 'photo' as const, caption: item.caption, photo: await photo(item.photo) }
          : {
              kind: 'comparison' as const,
              caption: item.caption,
              before: await photo(item.before),
              after: await photo(item.after),
            },
      ),
    ),
  };
}

export const reportNotFound = () =>
  new ApiError(404, 'report_not_found', 'This report does not exist or you cannot see it.');
const conflict = () =>
  new ApiError(
    409,
    'version_conflict',
    'Someone else changed this report while you were editing. Reload to see their changes.',
  );

/** Photo reports of work projects (VIS-021, C.5.7). */
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

@Injectable()
export class ReportsService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(STORAGE) private readonly storage: ObjectStorage,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
  ) {}

  tx<T>(tenant: TenantContext, fn: (tx: Transaction) => Promise<T>) {
    return this.projects.tx(tenant, fn);
  }

  private audit(
    tx: Transaction,
    tenant: TenantContext,
    action: string,
    report: ProjectReport,
    metadata: Record<string, unknown> = {},
  ) {
    return recordAuditEvent(tx, {
      organizationId: tenant.organizationId,
      actor: { type: 'user', userId: tenant.userId },
      action,
      entityType: 'report',
      entityId: report.id,
      request: currentRequestContext(),
      metadata: { projectId: report.projectId, title: report.title, ...metadata },
    });
  }

  /** A report the caller may see: its project must be visible to them. */
  async report(tx: Transaction, tenant: TenantContext, id: string, lock = false) {
    const query = tx
      .select()
      .from(projectReports)
      .where(
        and(
          eq(projectReports.organizationId, tenant.organizationId),
          eq(projectReports.id, id),
          isNull(projectReports.archivedAt),
        ),
      );
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw reportNotFound();
    try {
      await this.projects.project(tx, tenant, row.projectId);
    } catch {
      throw reportNotFound();
    }
    return row;
  }

  // ---- Drafts ----------------------------------------------------------------------------------

  list(tenant: TenantContext, projectId: string): Promise<{ data: ReportSummary[] }> {
    return this.tx(tenant, async (tx) => {
      await this.projects.project(tx, tenant, projectId);
      const org = tenant.organizationId;
      const rows = await tx
        .select({
          report: projectReports,
          itemCount: sql<number>`(select count(*)::int from report_items i
            where i.organization_id = ${projectReports.organizationId} and i.report_id = ${projectReports.id})`,
        })
        .from(projectReports)
        .where(
          and(
            eq(projectReports.organizationId, org),
            eq(projectReports.projectId, projectId),
            isNull(projectReports.archivedAt),
          ),
        )
        .orderBy(desc(projectReports.id));
      const revisions =
        rows.length === 0
          ? []
          : await tx
              .select({
                reportId: reportRevisions.reportId,
                revision: reportRevisions.revision,
                state: reportRevisions.state,
                pdfStatus: reportRevisions.pdfStatus,
              })
              .from(reportRevisions)
              .where(
                and(
                  eq(reportRevisions.organizationId, org),
                  inArray(
                    reportRevisions.reportId,
                    rows.map((r) => r.report.id),
                  ),
                ),
              )
              .orderBy(desc(reportRevisions.revision));
      return {
        data: rows.map(({ report: r, itemCount }) => {
          const mine = revisions.filter((v) => v.reportId === r.id);
          const latest = mine[0];
          return {
            id: r.id,
            projectId: r.projectId,
            template: r.template,
            title: r.title,
            itemCount,
            latestRevision: latest
              ? { revision: latest.revision, state: latest.state, pdfStatus: latest.pdfStatus }
              : null,
            approvedRevision: mine.find((v) => v.state === 'approved')?.revision ?? null,
            updatedAt: r.updatedAt.toISOString(),
          };
        }),
      };
    });
  }

  create(tenant: TenantContext, projectId: string, input: CreateReportInput): Promise<Report> {
    return this.tx(tenant, async (tx) => {
      const project = await this.projects.project(tx, tenant, projectId);
      if (project.archivedAt) {
        throw new ApiError(409, 'project_archived', 'Restore the project before adding a report.');
      }
      const [report] = await tx
        .insert(projectReports)
        .values({
          organizationId: tenant.organizationId,
          projectId,
          template: input.template,
          title: input.title,
          summary: input.summary,
          includeJobFacts: input.includeJobFacts,
          watermark: input.watermark,
          createdByUserId: tenant.userId,
        })
        .returning();
      await this.setItems(tx, tenant, report!, input.items);
      await this.audit(tx, tenant, 'report.created', report!, { template: input.template });
      return this.load(tx, tenant, report!.id);
    });
  }

  get(tenant: TenantContext, id: string): Promise<Report> {
    return this.tx(tenant, (tx) => this.load(tx, tenant, id));
  }

  update(tenant: TenantContext, id: string, input: UpdateReportInput): Promise<Report> {
    return this.tx(tenant, async (tx) => {
      const report = await this.report(tx, tenant, id, true);
      if (report.version !== input.version) throw conflict();
      const { version: _version, items, ...fields } = input;
      await tx
        .update(projectReports)
        .set({ ...fields, version: sql`${projectReports.version} + 1` })
        .where(
          and(eq(projectReports.organizationId, tenant.organizationId), eq(projectReports.id, id)),
        );
      if (items) {
        await tx
          .delete(reportItems)
          .where(
            and(
              eq(reportItems.organizationId, tenant.organizationId),
              eq(reportItems.reportId, id),
            ),
          );
        await this.setItems(tx, tenant, report, items);
      }
      await this.audit(tx, tenant, 'report.updated', report, {
        fields: Object.keys(input).filter((k) => k !== 'version'),
      });
      return this.load(tx, tenant, id);
    });
  }

  /**
   * VIS-013: photos chosen in the library go to the end of the draft. Photos already in it, not
   * photos of its project, or past the item limit are skipped and reported, not refused.
   */
  addPhotos(
    tenant: TenantContext,
    id: string,
    input: AddReportPhotosInput,
  ): Promise<AddReportPhotosResult> {
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const report = await this.report(tx, tenant, id, true);
      if (report.version !== input.version) throw conflict();
      const current = await tx
        .select()
        .from(reportItems)
        .where(and(eq(reportItems.organizationId, org), eq(reportItems.reportId, id)))
        .orderBy(asc(reportItems.position));
      const ids = [...new Set(input.mediaIds)];
      const photos = await tx
        .select({ id: mediaAssets.id, archivedAt: mediaAssets.archivedAt })
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.organizationId, org),
            eq(mediaAssets.projectId, report.projectId),
            eq(mediaAssets.kind, 'photo'),
            inArray(mediaAssets.id, ids),
          ),
        );
      const present = new Set(current.flatMap((i) => (i.assetId ? [i.assetId] : [])));
      const added: string[] = [];
      const skipped: AddReportPhotosResult['skipped'] = [];
      for (const mediaId of ids) {
        const photo = photos.find((p) => p.id === mediaId);
        if (present.has(mediaId)) {
          skipped.push({ id: mediaId, code: 'duplicate_item', message: 'Already in the report' });
        } else if (!photo || photo.archivedAt) {
          skipped.push({
            id: mediaId,
            code: 'invalid_item',
            message: 'Only photos of this project can go in the report',
          });
        } else if (current.length + added.length >= REPORT_MAX_ITEMS) {
          skipped.push({
            id: mediaId,
            code: 'report_full',
            message: `A report can have up to ${REPORT_MAX_ITEMS} items`,
          });
        } else {
          added.push(mediaId);
        }
      }
      if (added.length > 0) {
        await tx.insert(reportItems).values(
          added.map((assetId, i) => ({
            organizationId: org,
            reportId: id,
            position: current.length + i,
            kind: 'photo' as const,
            assetId,
            comparisonId: null,
            caption: '',
          })),
        );
        await tx
          .update(projectReports)
          .set({ version: sql`${projectReports.version} + 1` })
          .where(and(eq(projectReports.organizationId, org), eq(projectReports.id, id)));
        await this.audit(tx, tenant, 'report.updated', report, {
          fields: ['items'],
          added: added.length,
        });
      }
      return { report: await this.load(tx, tenant, id), added, skipped };
    });
  }

  /** Items must be photos or before/after pairs of the report's own project. */
  private async setItems(
    tx: Transaction,
    tenant: TenantContext,
    report: ProjectReport,
    items: ReportItemInput[],
  ) {
    if (items.length === 0) return;
    const org = tenant.organizationId;
    const mediaIds = items.flatMap((i) => (i.kind === 'photo' ? [i.mediaId] : []));
    const pairIds = items.flatMap((i) => (i.kind === 'comparison' ? [i.comparisonId] : []));
    const photos =
      mediaIds.length === 0
        ? []
        : await tx
            .select({ id: mediaAssets.id })
            .from(mediaAssets)
            .where(
              and(
                eq(mediaAssets.organizationId, org),
                eq(mediaAssets.projectId, report.projectId),
                eq(mediaAssets.kind, 'photo'),
                inArray(mediaAssets.id, mediaIds),
              ),
            );
    const pairs =
      pairIds.length === 0
        ? []
        : await tx
            .select({ id: mediaComparisons.id })
            .from(mediaComparisons)
            .where(
              and(
                eq(mediaComparisons.organizationId, org),
                eq(mediaComparisons.projectId, report.projectId),
                inArray(mediaComparisons.id, pairIds),
              ),
            );
    const photoSet = new Set(photos.map((p) => p.id));
    const pairSet = new Set(pairs.map((p) => p.id));
    const seen = new Set<string>();
    const errors = items.flatMap((item, i) => {
      const ref = item.kind === 'photo' ? item.mediaId : item.comparisonId;
      if (seen.has(ref)) {
        return [
          { path: `body.items.${i}`, code: 'duplicate_item', message: 'Already in the report' },
        ];
      }
      seen.add(ref);
      const ok = item.kind === 'photo' ? photoSet.has(ref) : pairSet.has(ref);
      return ok
        ? []
        : [
            {
              path: `body.items.${i}`,
              code: 'invalid_item',
              message:
                item.kind === 'photo'
                  ? 'Choose a photo of this project'
                  : 'Choose a before/after pair of this project',
            },
          ];
    });
    if (errors.length > 0) throw new RequestValidationError(errors);
    await tx.insert(reportItems).values(
      items.map((item, position) => ({
        organizationId: org,
        reportId: report.id,
        position,
        kind: item.kind,
        assetId: item.kind === 'photo' ? item.mediaId : null,
        comparisonId: item.kind === 'comparison' ? item.comparisonId : null,
        caption: item.caption,
      })),
    );
  }

  private async names(tx: Transaction, ids: (string | null)[]) {
    const wanted = [...new Set(ids.filter((v): v is string => !!v))];
    if (wanted.length === 0) return new Map<string, string>();
    const rows = await tx
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, wanted));
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  private async revisionSummaries(
    tx: Transaction,
    tenant: TenantContext,
    rows: ReportRevisionRow[],
  ): Promise<ReportRevisionSummary[]> {
    if (rows.length === 0) return [];
    const names = await this.names(
      tx,
      rows.flatMap((r) => [r.createdByUserId, r.reviewedByUserId]),
    );
    const links = await tx
      .select({ revisionId: shareLinks.reportRevisionId, n: sql<number>`count(*)::int` })
      .from(shareLinks)
      .where(
        and(
          eq(shareLinks.organizationId, tenant.organizationId),
          inArray(
            shareLinks.reportRevisionId,
            rows.map((r) => r.id),
          ),
          isNull(shareLinks.revokedAt),
          gt(shareLinks.expiresAt, sql`now()`),
        ),
      )
      .groupBy(shareLinks.reportRevisionId);
    const signed = await tx
      .select({
        id: reportSignatures.id,
        revisionId: reportSignatures.revisionId,
        signerName: reportSignatures.signerName,
        signerRole: reportSignatures.signerRole,
        intent: reportSignatures.intent,
        signedAt: reportSignatures.signedAt,
      })
      .from(reportSignatures)
      .where(
        and(
          eq(reportSignatures.organizationId, tenant.organizationId),
          inArray(
            reportSignatures.revisionId,
            rows.map((r) => r.id),
          ),
        ),
      )
      .orderBy(asc(reportSignatures.signedAt));
    const ref = (id: string | null) => (id ? { id, name: names.get(id) ?? '' } : null);
    return rows.map((r) => {
      const signatures = signed
        .filter((x) => x.revisionId === r.id)
        .map((x) => ({
          id: x.id,
          signerName: x.signerName,
          signerRole: x.signerRole,
          intent: x.intent,
          signedAt: x.signedAt.toISOString(),
        }));
      return {
        id: r.id,
        revision: r.revision,
        state: r.state,
        pdfStatus: r.pdfStatus,
        pdfFailure: r.pdfFailure,
        itemCount: (r.content as StoredReportContent).items.length,
        createdBy: ref(r.createdByUserId),
        createdAt: r.createdAt.toISOString(),
        reviewedBy: ref(r.reviewedByUserId),
        reviewedAt: r.reviewedAt?.toISOString() ?? null,
        revokedReason: r.revokedReason,
        activeLinks: links.find((l) => l.revisionId === r.id)?.n ?? 0,
        allowedActions: reportRevisionActions(
          r.state as ReportRevisionState,
          r.pdfStatus as ReportPdfStatus,
          signatures.length > 0,
        ),
        signatures,
      };
    });
  }

  /** VIS-025: the full evidence of each signature on a revision, oldest first. */
  private async signatureEvidence(
    tx: Transaction,
    tenant: TenantContext,
    revisionId: string,
  ): Promise<ReportSignature[]> {
    const rows = await tx
      .select()
      .from(reportSignatures)
      .where(
        and(
          eq(reportSignatures.organizationId, tenant.organizationId),
          eq(reportSignatures.revisionId, revisionId),
        ),
      )
      .orderBy(asc(reportSignatures.signedAt));
    const names = await this.names(
      tx,
      rows.map((r) => r.capturedByUserId),
    );
    const linkIds = rows.flatMap((r) => (r.shareLinkId ? [r.shareLinkId] : []));
    const links =
      linkIds.length === 0
        ? []
        : await tx
            .select({ id: shareLinks.id, title: shareLinks.title })
            .from(shareLinks)
            .where(
              and(
                eq(shareLinks.organizationId, tenant.organizationId),
                inArray(shareLinks.id, linkIds),
              ),
            );
    return rows.map((r) => ({
      id: r.id,
      revision: r.revision,
      signerName: r.signerName,
      signerRole: r.signerRole,
      intent: r.intent,
      signedAt: r.signedAt.toISOString(),
      documentSha256: r.documentSha256,
      statement: r.statement,
      consentText: r.consentText,
      image: `data:image/png;base64,${r.imagePng.toString('base64')}`,
      imageSha256: r.imageSha256,
      capturedBy: r.capturedByUserId
        ? { id: r.capturedByUserId, name: names.get(r.capturedByUserId) ?? '' }
        : null,
      shareLink: links.find((l) => l.id === r.shareLinkId) ?? null,
      ipAddress: r.ipAddress,
      userAgent: r.userAgent,
    }));
  }

  private async presentRevision(
    tx: Transaction,
    tenant: TenantContext,
    reportId: string,
    row: ReportRevisionRow,
  ): Promise<ReportRevision> {
    const [summary] = await this.revisionSummaries(tx, tenant, [row]);
    return {
      ...summary!,
      reportId,
      content: await presentReportContent(this.storage, row.content as StoredReportContent),
      pdfSha256: row.pdfSha256,
      signatureEvidence: await this.signatureEvidence(tx, tenant, row.id),
    };
  }

  async load(tx: Transaction, tenant: TenantContext, id: string): Promise<Report> {
    const report = await this.report(tx, tenant, id);
    const org = tenant.organizationId;
    const project = await this.projects.project(tx, tenant, report.projectId);
    const items = await tx
      .select()
      .from(reportItems)
      .where(and(eq(reportItems.organizationId, org), eq(reportItems.reportId, id)))
      .orderBy(asc(reportItems.position));
    const pairs = await this.pairsOf(
      tx,
      org,
      items.flatMap((i) => (i.comparisonId ? [i.comparisonId] : [])),
    );
    const assetIds = [
      ...items.flatMap((i) => (i.assetId ? [i.assetId] : [])),
      ...pairs.flatMap((p) => [p.beforeAssetId, p.afterAssetId]),
    ];
    const photos = await this.photosOf(tx, org, assetIds);
    const thumb = (assetId: string) => {
      const p = photos.get(assetId);
      return p?.thumbnailKey
        ? this.storage.presignDownload(p.thumbnailKey, VIEW_URL_SECONDS)
        : null;
    };
    const revisions = await tx
      .select()
      .from(reportRevisions)
      .where(and(eq(reportRevisions.organizationId, org), eq(reportRevisions.reportId, id)))
      .orderBy(desc(reportRevisions.revision));
    const names = await this.names(tx, [report.createdByUserId]);
    return {
      id: report.id,
      project: { id: project.id, title: project.name },
      template: report.template,
      title: report.title,
      summary: report.summary,
      includeJobFacts: report.includeJobFacts,
      watermark: report.watermark,
      items: await Promise.all(
        items.map(async (i) => {
          if (i.kind === 'photo') {
            return {
              kind: 'photo' as const,
              mediaId: i.assetId!,
              caption: i.caption,
              available: Boolean(photos.get(i.assetId!)?.usable),
              thumbnailUrl: await thumb(i.assetId!),
            };
          }
          const pair = pairs.find((p) => p.id === i.comparisonId);
          return {
            kind: 'comparison' as const,
            comparisonId: i.comparisonId!,
            caption: i.caption,
            available: Boolean(
              pair?.customerVisible &&
              photos.get(pair.beforeAssetId)?.usable &&
              photos.get(pair.afterAssetId)?.usable,
            ),
            beforeThumbnailUrl: pair ? await thumb(pair.beforeAssetId) : null,
            afterThumbnailUrl: pair ? await thumb(pair.afterAssetId) : null,
          };
        }),
      ),
      revisions: await this.revisionSummaries(tx, tenant, revisions),
      createdBy: { id: report.createdByUserId, name: names.get(report.createdByUserId) ?? '' },
      createdAt: report.createdAt.toISOString(),
      updatedAt: report.updatedAt.toISOString(),
      version: report.version,
    };
  }

  private pairsOf(tx: Transaction, org: string, ids: string[]) {
    if (ids.length === 0) return Promise.resolve([]);
    return tx
      .select({
        id: mediaComparisons.id,
        beforeAssetId: mediaComparisons.beforeAssetId,
        afterAssetId: mediaComparisons.afterAssetId,
        customerVisible: mediaComparisons.customerVisible,
      })
      .from(mediaComparisons)
      .where(and(eq(mediaComparisons.organizationId, org), inArray(mediaComparisons.id, ids)));
  }

  /**
   * Photo facts for reports: preview and thumbnail keys, the latest markup if it is marked
   * shareable (C.5.4) and the blurred copy customers see instead of the preview (VIS-009). A
   * photo is usable when ready, not archived and with a preview.
   */
  async photosOf(tx: Transaction, org: string, ids: string[]) {
    const result = new Map<
      string,
      {
        usable: boolean;
        fileName: string;
        previewKey: string | null;
        thumbnailKey: string | null;
        width: number | null;
        height: number | null;
        capturedAt: string | null;
        annotations: AnnotationObject[];
        redaction: ExportMarkup['redaction'];
      }
    >();
    if (ids.length === 0) return result;
    const assets = await tx
      .select()
      .from(mediaAssets)
      .where(and(eq(mediaAssets.organizationId, org), inArray(mediaAssets.id, ids)));
    const variants = await tx
      .select({
        assetId: mediaVariants.assetId,
        purpose: mediaVariants.purpose,
        key: mediaVariants.objectKey,
      })
      .from(mediaVariants)
      .where(and(eq(mediaVariants.organizationId, org), inArray(mediaVariants.assetId, ids)));
    const markup = await exportMarkup(tx, org, ids);
    for (const a of assets) {
      const variant = (purpose: string) =>
        variants.find((v) => v.assetId === a.id && v.purpose === purpose)?.key ?? null;
      const latest = markup.get(a.id);
      const previewKey = variant('preview');
      result.set(a.id, {
        usable: a.status === 'ready' && !a.archivedAt && a.kind === 'photo' && !!previewKey,
        fileName: a.originalFilename,
        previewKey,
        thumbnailKey: variant('thumbnail'),
        width: a.width,
        height: a.height,
        capturedAt: a.capturedAt?.toISOString() ?? null,
        annotations: latest?.annotations ?? [],
        redaction: latest?.redaction ?? null,
      });
    }
    return result;
  }

  // ---- Revisions -------------------------------------------------------------------------------

  /** Freezes the draft as the next revision and queues the PDF (C.5.7). */
  generate(tenant: TenantContext, id: string, version: number): Promise<Report> {
    return this.tx(tenant, async (tx) => {
      const report = await this.report(tx, tenant, id, true);
      if (report.version !== version) throw conflict();
      const org = tenant.organizationId;
      const content = await this.snapshot(tx, tenant, report);
      if (content.items.length === 0) {
        throw new RequestValidationError([
          {
            path: 'body',
            code: 'report_empty',
            message: 'Add at least one ready photo or customer-visible before/after pair',
          },
        ]);
      }
      const [{ next }] = (
        await tx.execute<{ next: number }>(
          sql`select coalesce(max(revision), 0)::int + 1 as next from report_revisions
              where organization_id = ${org} and report_id = ${id}`,
        )
      ).rows as [{ next: number }];
      content.revision = next;
      const [revision] = await tx
        .insert(reportRevisions)
        .values({
          organizationId: org,
          reportId: id,
          revision: next,
          content,
          createdByUserId: tenant.userId,
        })
        .returning();
      const sources = [
        ...new Set(
          content.items.flatMap((i) =>
            i.kind === 'photo' ? [i.photo.mediaId] : [i.before.mediaId, i.after.mediaId],
          ),
        ),
      ];
      await tx
        .insert(reportRevisionMedia)
        .values(
          sources.map((assetId) => ({ organizationId: org, revisionId: revision!.id, assetId })),
        );
      await enqueueOutboxEvent(tx, {
        organizationId: org,
        eventType: 'report.render_requested',
        aggregateType: 'report',
        aggregateId: id,
        payload: { revisionId: revision!.id },
      });
      await this.audit(tx, tenant, 'report.generated', report, {
        revision: next,
        items: content.items.length,
      });
      return this.load(tx, tenant, id);
    });
  }

  private async snapshot(
    tx: Transaction,
    tenant: TenantContext,
    report: ProjectReport,
  ): Promise<StoredReportContent> {
    const org = tenant.organizationId;
    const [facts] = await tx
      .select({
        name: organizations.displayName,
        locale: organizations.locale,
        timezone: organizations.timezone,
        dateFormat: organizationSettings.dateFormat,
        timeFormat: organizationSettings.timeFormat,
        today: sql<string>`(now() at time zone ${organizations.timezone})::date::text`,
        address: organizationSettings.serviceAddress,
        email: organizationSettings.contactEmail,
        phone: organizationSettings.contactPhone,
        logoKey: organizationSettings.logoKey,
      })
      .from(organizations)
      .innerJoin(organizationSettings, eq(organizationSettings.organizationId, organizations.id))
      .where(eq(organizations.id, org));
    const project = await this.projects.project(tx, tenant, report.projectId);
    const [customer] = await tx
      .select({ name: customers.displayName })
      .from(customers)
      .where(and(eq(customers.organizationId, org), eq(customers.id, project.customerId)));
    const [location] = project.serviceLocationId
      ? await tx
          .select({
            name: serviceLocations.name,
            line1: serviceLocations.line1,
            city: serviceLocations.city,
          })
          .from(serviceLocations)
          .where(
            and(
              eq(serviceLocations.organizationId, org),
              eq(serviceLocations.id, project.serviceLocationId),
            ),
          )
      : [];
    const [job] = project.jobId
      ? await tx
          .select({ number: jobs.number, title: jobs.title })
          .from(jobs)
          .where(and(eq(jobs.organizationId, org), eq(jobs.id, project.jobId)))
      : [];
    const items = await tx
      .select()
      .from(reportItems)
      .where(and(eq(reportItems.organizationId, org), eq(reportItems.reportId, report.id)))
      .orderBy(asc(reportItems.position));
    const pairs = await this.pairsOf(
      tx,
      org,
      items.flatMap((i) => (i.comparisonId ? [i.comparisonId] : [])),
    );
    const photos = await this.photosOf(tx, org, [
      ...items.flatMap((i) => (i.assetId ? [i.assetId] : [])),
      ...pairs.flatMap((p) => [p.beforeAssetId, p.afterAssetId]),
    ]);
    // Photos whose blurred copy is not ready: customers must never get the preview instead.
    const unready: { fileName: string; status: 'pending' | 'failed' }[] = [];
    const stored = (mediaId: string): StoredPhoto | null => {
      const p = photos.get(mediaId);
      if (!p?.usable) return null;
      if (p.redaction && p.redaction.status !== 'ready') {
        unready.push({ fileName: p.fileName, status: p.redaction.status });
        return null;
      }
      return {
        mediaId,
        imageKey: p.redaction?.key ?? p.previewKey,
        width: p.width,
        height: p.height,
        capturedAt: p.capturedAt,
        annotations: p.annotations,
      };
    };
    const frozen: StoredReportContent['items'] = [];
    for (const item of items) {
      if (item.kind === 'photo') {
        const photo = stored(item.assetId!);
        if (photo) frozen.push({ kind: 'photo', caption: item.caption, photo });
      } else {
        const pair = pairs.find((p) => p.id === item.comparisonId);
        if (!pair?.customerVisible) continue;
        const before = stored(pair.beforeAssetId);
        const after = stored(pair.afterAssetId);
        if (before && after)
          frozen.push({ kind: 'comparison', caption: item.caption, before, after });
      }
    }
    const failed = unready.find((u) => u.status === 'failed');
    if (failed) {
      throw new ApiError(
        409,
        'redaction_failed',
        `The blurred copy of ${failed.fileName} could not be made. Save its markup again or take it out of the report.`,
      );
    }
    if (unready.length > 0) {
      throw new ApiError(
        409,
        'redaction_pending',
        'A blurred copy of a photo is still being made. Try again in a moment.',
      );
    }
    const preparer = await this.names(tx, [tenant.userId]);
    const label = location
      ? [location.name, location.line1, location.city].filter(Boolean).join(', ')
      : null;
    return {
      template: report.template,
      title: report.title,
      summary: report.summary,
      generatedOn: facts!.today,
      locale: facts!.locale,
      timezone: project.timezone,
      dateFormat: facts!.dateFormat,
      timeFormat: facts!.timeFormat,
      revision: 0,
      preparedBy: preparer.get(tenant.userId) ?? '',
      business: {
        name: facts!.name,
        address: (facts!.address as PostalAddress | null) ?? null,
        email: facts!.email ?? null,
        phone: facts!.phone ?? null,
        logoKey: facts!.logoKey ?? null,
      },
      customer: {
        name: customer?.name ?? '',
        location: report.includeJobFacts ? label : null,
      },
      job: report.includeJobFacts && job ? { number: job.number, title: job.title } : null,
      watermark: report.watermark ? await this.watermarkFor(tx, org, facts!.logoKey) : null,
      items: frozen,
    };
  }

  /** VIS-010: the placement frozen into a revision whose PDF carries the logo. */
  private async watermarkFor(tx: Transaction, org: string, logoKey: string | null) {
    if (!logoKey || !(await this.storage.head(logoKey))) {
      throw new ApiError(
        409,
        'watermark_needs_logo',
        'Upload a logo under Settings → Business, or turn off the watermark for this report.',
      );
    }
    const { position, scalePercent, opacityPercent } = await loadWatermarkProfile(tx, org);
    return { position, scalePercent, opacityPercent };
  }

  async revisionRow(
    tx: Transaction,
    tenant: TenantContext,
    reportId: string,
    revision: number,
    lock = false,
  ) {
    const query = tx
      .select()
      .from(reportRevisions)
      .where(
        and(
          eq(reportRevisions.organizationId, tenant.organizationId),
          eq(reportRevisions.reportId, reportId),
          eq(reportRevisions.revision, revision),
        ),
      );
    const [row] = lock ? await query.for('update') : await query;
    if (!row) {
      throw new ApiError(404, 'revision_not_found', `Revision ${revision} does not exist.`);
    }
    return row;
  }

  revision(tenant: TenantContext, reportId: string, revision: number): Promise<ReportRevision> {
    return this.tx(tenant, async (tx) => {
      await this.report(tx, tenant, reportId);
      const row = await this.revisionRow(tx, tenant, reportId, revision);
      return this.presentRevision(tx, tenant, reportId, row);
    });
  }

  /**
   * VIS-025: record a signature on the approved revision. The signer's consent wording, the
   * revision number and the SHA-256 of the exact PDF are stored with it; rows never change.
   */
  sign(
    tenant: TenantContext,
    reportId: string,
    revision: number,
    input: SignReportRevisionInput,
  ): Promise<ReportRevision> {
    return this.tx(tenant, async (tx) => {
      const report = await this.report(tx, tenant, reportId, true);
      const row = await this.revisionRow(tx, tenant, reportId, revision, true);
      if (row.state !== 'approved' || row.pdfStatus !== 'ready' || !row.pdfSha256) {
        throw new ApiError(
          409,
          'revision_not_signable',
          row.state === 'pending_review'
            ? 'Approve this revision before asking for a signature.'
            : `Revision ${revision} is ${row.state.replace('_', ' ')}. Only the approved revision can be signed.`,
        );
      }
      const image = Buffer.from(input.imagePng, 'base64');
      if (image.length < 64 || image.length > 300_000 || !image.subarray(0, 8).equals(PNG_MAGIC)) {
        throw new RequestValidationError([
          { path: 'body.imagePng', code: 'invalid_image', message: 'Send the signature as a PNG' },
        ]);
      }
      const imageSha256 = createHash('sha256').update(image).digest('hex');
      const request = currentRequestContext();
      const [signature] = await tx
        .insert(reportSignatures)
        .values({
          organizationId: tenant.organizationId,
          reportId,
          revisionId: row.id,
          revision,
          documentSha256: row.pdfSha256,
          signerName: input.signerName,
          signerRole: input.signerRole,
          intent: input.intent,
          statement: input.statement,
          consentText: REPORT_SIGNATURE_CONSENT,
          imagePng: image,
          imageSha256,
          capturedByUserId: tenant.userId,
          ipAddress: request?.ipAddress ?? null,
          userAgent: request?.userAgent?.slice(0, 500) ?? null,
        })
        .returning({ id: reportSignatures.id });
      await this.audit(tx, tenant, 'report.signed', report, {
        revision,
        signatureId: signature!.id,
        signerName: input.signerName,
        signerRole: input.signerRole,
        intent: input.intent,
        documentSha256: row.pdfSha256,
        imageSha256,
      });
      return this.presentRevision(tx, tenant, reportId, row);
    });
  }

  pdf(tenant: TenantContext, reportId: string, revision: number) {
    return this.tx(tenant, async (tx) => {
      const report = await this.report(tx, tenant, reportId);
      const row = await this.revisionRow(tx, tenant, reportId, revision);
      return this.readPdf(report.title, row);
    });
  }

  /** The stored PDF of a rendered revision. */
  async readPdf(title: string, row: ReportRevisionRow) {
    if (row.pdfStatus !== 'ready' || !row.pdfKey) {
      throw new ApiError(
        409,
        'report_not_rendered',
        row.pdfStatus === 'failed'
          ? 'The PDF could not be made. Generate a new revision.'
          : 'The PDF is still being made. Try again in a moment.',
      );
    }
    const head = await this.storage.head(row.pdfKey);
    if (!head) throw new ApiError(404, 'pdf_missing', 'The PDF is no longer stored.');
    const slug =
      title
        .replace(/[^\w-]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 60) || 'report';
    return {
      filename: `${slug}-r${row.revision}.pdf`,
      body: Buffer.from(await this.storage.readPrefix(row.pdfKey, head.size)),
    };
  }

  approve(tenant: TenantContext, reportId: string, revision: number): Promise<Report> {
    return this.tx(tenant, async (tx) => {
      const report = await this.report(tx, tenant, reportId, true);
      const row = await this.revisionRow(tx, tenant, reportId, revision, true);
      const allowed = reportRevisionActions(
        row.state as ReportRevisionState,
        row.pdfStatus as ReportPdfStatus,
      );
      if (!allowed.includes('approve')) {
        throw new ApiError(
          409,
          row.state === 'pending_review' ? 'report_not_rendered' : 'invalid_transition',
          row.state === 'pending_review'
            ? 'Wait until the PDF is ready, then approve it.'
            : `Revision ${revision} is ${row.state.replace('_', ' ')} and cannot be approved.`,
        );
      }
      const org = tenant.organizationId;
      const superseded = await tx
        .update(reportRevisions)
        .set({ state: 'superseded' })
        .where(
          and(
            eq(reportRevisions.organizationId, org),
            eq(reportRevisions.reportId, reportId),
            eq(reportRevisions.state, 'approved'),
          ),
        )
        .returning({ revision: reportRevisions.revision });
      await tx
        .update(reportRevisions)
        .set({ state: 'approved', reviewedByUserId: tenant.userId, reviewedAt: sql`now()` })
        .where(and(eq(reportRevisions.organizationId, org), eq(reportRevisions.id, row.id)));
      await this.audit(tx, tenant, 'report.approved', report, {
        revision,
        superseded: superseded.map((s) => s.revision),
      });
      return this.load(tx, tenant, reportId);
    });
  }

  revoke(
    tenant: TenantContext,
    reportId: string,
    revision: number,
    reason: string,
  ): Promise<Report> {
    return this.tx(tenant, async (tx) => {
      const report = await this.report(tx, tenant, reportId, true);
      const row = await this.revisionRow(tx, tenant, reportId, revision, true);
      if (row.state === 'revoked') {
        throw new ApiError(409, 'invalid_transition', `Revision ${revision} is already revoked.`);
      }
      const [signed] = await tx
        .select({ id: reportSignatures.id })
        .from(reportSignatures)
        .where(
          and(
            eq(reportSignatures.organizationId, tenant.organizationId),
            eq(reportSignatures.revisionId, row.id),
          ),
        )
        .limit(1);
      if (signed) {
        throw new ApiError(
          409,
          'revision_signed',
          `Revision ${revision} has been signed, so it stays on record. Generate and approve a new revision to replace it.`,
        );
      }
      const org = tenant.organizationId;
      await tx
        .update(reportRevisions)
        .set({ state: 'revoked', revokedReason: reason })
        .where(and(eq(reportRevisions.organizationId, org), eq(reportRevisions.id, row.id)));
      // VIS-019: links to a withdrawn revision stop working at once.
      const links = await tx
        .update(shareLinks)
        .set({ revokedAt: sql`now()`, revokedByUserId: tenant.userId })
        .where(
          and(
            eq(shareLinks.organizationId, org),
            eq(shareLinks.reportRevisionId, row.id),
            isNull(shareLinks.revokedAt),
          ),
        )
        .returning({ id: shareLinks.id });
      await this.audit(tx, tenant, 'report.revoked', report, {
        revision,
        reason,
        linksRevoked: links.length,
      });
      return this.load(tx, tenant, reportId);
    });
  }
}
