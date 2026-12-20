import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Inject, Injectable } from '@nestjs/common';
import type {
  AnnotationObject,
  CreateShareLinkInput,
  PublicShare,
  PublicShareLookupInput,
  PublicShareSignInput,
  ShareLink,
  ShareLinkCreated,
  ShareLinkDetail,
} from '@fsm/contracts';
import {
  REPORT_SIGNATURE_CONSENT,
  REPORT_SIGNATURE_STATEMENTS,
  shareLinkState,
  type ShareAccessOutcome,
} from '@fsm/domain';
import {
  and,
  asc,
  desc,
  enqueueOutboxEvent,
  queueNotification,
  eq,
  inArray,
  isNotNull,
  isNull,
  mediaAnnotationRevisions,
  mediaAssets,
  mediaRedactions,
  mediaVariants,
  organizations,
  organizationSettings,
  projectReports,
  recordAuditEvent,
  reportRevisions,
  reportSignatures,
  shareAccessEvents,
  shareLinkMedia,
  shareLinkWatermarks,
  shareLinks,
  type ShareWatermark,
  sql,
  users,
  withTenant,
  type DatabaseHandle,
  type Transaction,
} from '@fsm/database';
import { ApiError, RequestValidationError } from '../../common/api-error.js';
import { organizationFormatter } from '../../common/display-format.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { APP_CONFIG, type AppConfig } from '../../config.js';
import { DATABASE } from '../../database/database.module.js';
import { RateLimiter } from '../../rate-limit/rate-limiter.js';
import { ObjectStorage, STORAGE } from '../../storage/storage.js';
import { drawnShapes, exportMarkup } from '../projects/export-markup.js';
import { ProjectsService } from '../projects/projects.service.js';
import { loadWatermarkProfile } from '../settings/watermark.js';
import {
  presentReportContent,
  ReportsService,
  type StoredReportContent,
} from '../reports/reports.service.js';

type LinkRow = typeof shareLinks.$inferSelect;

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
) => Promise<Buffer>;
/**
 * VIS-010: once a watermarked gallery link is turned off or has expired, its stored logo copies
 * serve nobody, so the worker deletes them. Claimed with a conditional update, so the revoke and
 * the scheduled sweep (or two sweeps) queue the deletion only once. Returns whether it was queued.
 */
export async function requestWatermarkRemoval(
  tx: Transaction,
  organizationId: string,
  linkId: string,
): Promise<boolean> {
  const [claimed] = await tx
    .update(shareLinks)
    .set({ watermarksRemovalRequestedAt: sql`now()` })
    .where(
      and(
        eq(shareLinks.organizationId, organizationId),
        eq(shareLinks.id, linkId),
        isNotNull(shareLinks.watermark),
        isNull(shareLinks.watermarksRemovalRequestedAt),
        sql`(${shareLinks.revokedAt} is not null or ${shareLinks.expiresAt} <= now())`,
      ),
    )
    .returning({ id: shareLinks.id });
  if (!claimed) return false;
  await enqueueOutboxEvent(tx, {
    organizationId,
    eventType: 'share_link.watermarks_removal_requested',
    aggregateType: 'share_link',
    aggregateId: linkId,
    payload: { linkId },
  });
  return true;
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
/** Wrong passcodes allowed per link and client before a pause (C.5.8). */
const PASSCODE_ATTEMPTS = 10;
const PASSCODE_WINDOW_SECONDS = 15 * 60;
const VIEW_URL_SECONDS = 15 * 60;

async function hashPasscode(passcode: string) {
  const salt = randomBytes(16);
  const key = await scryptAsync(passcode, salt, 32);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

async function passcodeMatches(passcode: string, stored: string) {
  const [, salt, key] = stored.split('$');
  if (!salt || !key) return false;
  const actual = await scryptAsync(passcode, Buffer.from(salt, 'hex'), 32);
  const expected = Buffer.from(key, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

const linkNotFound = () =>
  new ApiError(
    404,
    'link_not_found',
    'This link is no longer valid. Ask the business for a new one.',
  );
const notFound = () => new ApiError(404, 'share_link_not_found', 'Share link not found.');

/** Customer share links of reports and photo galleries (VIS-019, C.5.8). */
@Injectable()
export class SharingService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(ReportsService) private readonly reports: ReportsService,
    @Inject(STORAGE) private readonly storage: ObjectStorage,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private tx<T>(tenant: TenantContext, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(this.database.db, tenant, fn);
  }

  private audit(
    tx: Transaction,
    tenant: TenantContext,
    action: string,
    link: LinkRow,
    metadata: Record<string, unknown> = {},
  ) {
    return recordAuditEvent(tx, {
      organizationId: tenant.organizationId,
      actor: { type: 'user', userId: tenant.userId },
      action,
      entityType: 'share_link',
      entityId: link.id,
      request: currentRequestContext(),
      metadata: { projectId: link.projectId, kind: link.kind, title: link.title, ...metadata },
    });
  }

  // ---- Staff ---------------------------------------------------------------------------------

  private async present(tx: Transaction, org: string, rows: LinkRow[]): Promise<ShareLink[]> {
    if (rows.length === 0) return [];
    const now = new Date();
    const userIds = [
      ...new Set(rows.flatMap((r) => [r.createdByUserId, r.revokedByUserId]).filter(Boolean)),
    ] as string[];
    const names = new Map(
      (
        await tx
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, userIds))
      ).map((u) => [u.id, u.name]),
    );
    const ref = (id: string | null) => (id ? { id, name: names.get(id) ?? 'Former member' } : null);
    const revisionIds = rows.flatMap((r) => (r.reportRevisionId ? [r.reportRevisionId] : []));
    const revisions = revisionIds.length
      ? await tx
          .select({
            id: reportRevisions.id,
            reportId: reportRevisions.reportId,
            revision: reportRevisions.revision,
            items: sql<number>`jsonb_array_length(${reportRevisions.content}->'items')`,
            title: projectReports.title,
          })
          .from(reportRevisions)
          .innerJoin(
            projectReports,
            and(
              eq(projectReports.organizationId, reportRevisions.organizationId),
              eq(projectReports.id, reportRevisions.reportId),
            ),
          )
          .where(
            and(eq(reportRevisions.organizationId, org), inArray(reportRevisions.id, revisionIds)),
          )
      : [];
    const counts = await tx
      .select({ linkId: shareLinkMedia.linkId, n: sql<number>`count(*)::int` })
      .from(shareLinkMedia)
      .where(
        and(
          eq(shareLinkMedia.organizationId, org),
          inArray(
            shareLinkMedia.linkId,
            rows.map((r) => r.id),
          ),
        ),
      )
      .groupBy(shareLinkMedia.linkId);
    const marked = rows.filter((r) => r.watermark).map((r) => r.id);
    const marks = marked.length
      ? await tx
          .select({
            linkId: shareLinkWatermarks.linkId,
            status: shareLinkWatermarks.status,
            n: sql<number>`count(*)::int`,
          })
          .from(shareLinkWatermarks)
          .where(
            and(
              eq(shareLinkWatermarks.organizationId, org),
              inArray(shareLinkWatermarks.linkId, marked),
            ),
          )
          .groupBy(shareLinkWatermarks.linkId, shareLinkWatermarks.status)
      : [];
    const markCount = (linkId: string, status: 'ready' | 'pending' | 'failed' | 'removed') =>
      marks.find((m) => m.linkId === linkId && m.status === status)?.n ?? 0;
    const signed = await tx
      .select({
        linkId: reportSignatures.shareLinkId,
        name: reportSignatures.signerName,
        signedAt: reportSignatures.signedAt,
      })
      .from(reportSignatures)
      .where(
        and(
          eq(reportSignatures.organizationId, org),
          inArray(
            reportSignatures.shareLinkId,
            rows.map((r) => r.id),
          ),
        ),
      );
    return rows.map((r) => {
      const rev = revisions.find((v) => v.id === r.reportRevisionId);
      const sig = signed.find((x) => x.linkId === r.id);
      return {
        id: r.id,
        projectId: r.projectId,
        kind: r.kind,
        report: rev ? { id: rev.reportId, title: rev.title, revision: rev.revision } : null,
        title: r.title,
        recipientEmail: r.recipientEmail,
        hasPasscode: r.passcodeHash !== null,
        itemCount: rev ? rev.items : (counts.find((c) => c.linkId === r.id)?.n ?? 0),
        state: shareLinkState(r, now),
        expiresAt: r.expiresAt.toISOString(),
        revokedAt: r.revokedAt?.toISOString() ?? null,
        revokedBy: ref(r.revokedByUserId),
        createdBy: ref(r.createdByUserId),
        createdAt: r.createdAt.toISOString(),
        lastAccessedAt: r.lastAccessedAt?.toISOString() ?? null,
        accessCount: r.accessCount,
        signatureIntent: r.signatureIntent,
        signedBy: sig ? { name: sig.name, signedAt: sig.signedAt.toISOString() } : null,
        watermark: r.watermark
          ? {
              ready: markCount(r.id, 'ready'),
              pending: markCount(r.id, 'pending'),
              failed: markCount(r.id, 'failed'),
              removed: markCount(r.id, 'removed'),
            }
          : null,
      };
    });
  }

  list(tenant: TenantContext, projectId: string): Promise<{ data: ShareLink[] }> {
    return this.tx(tenant, async (tx) => {
      await this.projects.project(tx, tenant, projectId);
      const rows = await tx
        .select()
        .from(shareLinks)
        .where(
          and(
            eq(shareLinks.organizationId, tenant.organizationId),
            eq(shareLinks.projectId, projectId),
          ),
        )
        .orderBy(desc(shareLinks.createdAt), desc(shareLinks.id));
      return { data: await this.present(tx, tenant.organizationId, rows) };
    });
  }

  private async link(tx: Transaction, tenant: TenantContext, id: string, lock = false) {
    const query = tx
      .select()
      .from(shareLinks)
      .where(and(eq(shareLinks.organizationId, tenant.organizationId), eq(shareLinks.id, id)));
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw notFound();
    try {
      await this.projects.project(tx, tenant, row.projectId);
    } catch {
      throw notFound();
    }
    return row;
  }

  private async detail(tx: Transaction, tenant: TenantContext, row: LinkRow) {
    const [link] = await this.present(tx, tenant.organizationId, [row]);
    const access = await tx
      .select({ outcome: shareAccessEvents.outcome, at: shareAccessEvents.createdAt })
      .from(shareAccessEvents)
      .where(
        and(
          eq(shareAccessEvents.organizationId, tenant.organizationId),
          eq(shareAccessEvents.linkId, row.id),
        ),
      )
      .orderBy(desc(shareAccessEvents.createdAt), desc(shareAccessEvents.id))
      .limit(200);
    return {
      ...link!,
      access: access.map((a) => ({ outcome: a.outcome, at: a.at.toISOString() })),
    } satisfies ShareLinkDetail;
  }

  get(tenant: TenantContext, id: string): Promise<ShareLinkDetail> {
    return this.tx(tenant, async (tx) => this.detail(tx, tenant, await this.link(tx, tenant, id)));
  }

  revoke(tenant: TenantContext, id: string): Promise<ShareLinkDetail> {
    return this.tx(tenant, async (tx) => {
      const row = await this.link(tx, tenant, id, true);
      if (row.revokedAt) {
        throw new ApiError(409, 'invalid_transition', 'This link is already turned off.');
      }
      const [updated] = await tx
        .update(shareLinks)
        .set({ revokedAt: sql`now()`, revokedByUserId: tenant.userId })
        .where(and(eq(shareLinks.organizationId, tenant.organizationId), eq(shareLinks.id, id)))
        .returning();
      await this.audit(tx, tenant, 'share_link.revoked', row);
      await requestWatermarkRemoval(tx, tenant.organizationId, id);
      return this.detail(tx, tenant, updated!);
    });
  }

  create(
    tenant: TenantContext,
    projectId: string,
    input: CreateShareLinkInput,
  ): Promise<ShareLinkCreated> {
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const project = await this.projects.project(tx, tenant, projectId);
      if (project.archivedAt) {
        throw new ApiError(409, 'project_archived', 'Restore the project before sharing from it.');
      }
      let revisionId: string | null = null;
      let frozen: {
        assetId: string;
        caption: string;
        annotationRevision: number | null;
        redactionRevision: number | null;
      }[] = [];
      if (input.kind === 'report') {
        const report = await this.reports.report(tx, tenant, input.reportId);
        if (report.projectId !== projectId)
          throw new ApiError(404, 'report_not_found', 'Report not found.');
        const revision = await this.reports.revisionRow(
          tx,
          tenant,
          report.id,
          input.revision,
          true,
        );
        if (revision.state !== 'approved') {
          throw new ApiError(
            409,
            'revision_not_approved',
            'Only the approved revision of a report can be shared.',
          );
        }
        revisionId = revision.id;
      } else {
        frozen = await this.freezeGallery(tx, org, projectId, input.items);
      }
      const watermark =
        input.kind === 'gallery' && input.watermark ? await this.freezeWatermark(tx, org) : null;

      const token = randomBytes(32).toString('base64url');
      const passcodeHash = input.passcode ? await hashPasscode(input.passcode) : null;
      const [row] = await tx
        .insert(shareLinks)
        .values({
          organizationId: org,
          projectId,
          kind: input.kind,
          reportRevisionId: revisionId,
          title: input.title,
          recipientEmail: input.recipientEmail,
          tokenHash: hashToken(token),
          passcodeHash,
          signatureIntent: input.kind === 'report' ? input.signatureIntent : null,
          watermark,
          expiresAt: sql`now() + make_interval(days => ${input.expiresInDays})`,
          createdByUserId: tenant.userId,
        })
        .returning();
      if (frozen.length > 0) {
        await tx.insert(shareLinkMedia).values(
          frozen.map((f, position) => ({
            organizationId: org,
            linkId: row!.id,
            position,
            ...f,
          })),
        );
      }
      if (watermark) {
        await tx.insert(shareLinkWatermarks).values(
          frozen.map((f) => ({
            organizationId: org,
            linkId: row!.id,
            assetId: f.assetId,
            objectKey: `organizations/${org}/shares/${row!.id}/${f.assetId}.jpg`,
          })),
        );
        await enqueueOutboxEvent(tx, {
          organizationId: org,
          eventType: 'share_link.watermark_requested',
          aggregateType: 'share_link',
          aggregateId: row!.id,
          payload: { linkId: row!.id },
        });
      }
      // The fragment never reaches servers or Referer headers, keeping the token out of logs.
      const url = `${this.config.publicUrl.replace(/\/$/, '')}/share#${token}`;
      if (input.recipientEmail) {
        const [o] = await tx
          .select({ name: organizations.displayName })
          .from(organizations)
          .where(eq(organizations.id, org));
        await queueNotification(tx, {
          organizationId: org,
          template: 'share',
          eventType: 'share.email_requested',
          aggregateType: 'share_link',
          aggregateId: row!.id,
          recipient: { email: input.recipientEmail },
          entity: { type: 'share_link', id: row!.id },
          payload: {
            organizationDisplayName: o!.name,
            title: input.title,
            kind: input.kind,
            expiresAt: row!.expiresAt.toISOString(),
            expiresOn: (await organizationFormatter(tx, org)).dateTime(row!.expiresAt),
            hasPasscode: passcodeHash !== null,
            viewUrl: url,
          },
        });
      }
      await this.audit(tx, tenant, 'share_link.created', row!, {
        expiresAt: row!.expiresAt.toISOString(),
        protectedByCode: passcodeHash !== null,
        emailed: Boolean(input.recipientEmail),
        ...(input.kind === 'report'
          ? {
              reportId: input.reportId,
              revision: input.revision,
              signatureIntent: input.signatureIntent,
            }
          : {
              items: frozen.length,
              watermark: watermark
                ? {
                    position: watermark.position,
                    scalePercent: watermark.scalePercent,
                    opacityPercent: watermark.opacityPercent,
                    profileVersion: watermark.profileVersion,
                  }
                : null,
            }),
      });
      const [link] = await this.present(tx, org, [row!]);
      return { link: link!, url, emailed: Boolean(input.recipientEmail) };
    });
  }

  /** VIS-010: the watermark settings and logo a gallery keeps for its whole life. */
  private async freezeWatermark(tx: Transaction, org: string): Promise<ShareWatermark> {
    const profile = await loadWatermarkProfile(tx, org);
    if (!profile.logoKey || !(await this.storage.head(profile.logoKey))) {
      throw new ApiError(
        409,
        'no_logo',
        'Upload a logo under Settings → Business before sharing with a watermark.',
      );
    }
    return {
      position: profile.position,
      scalePercent: profile.scalePercent,
      opacityPercent: profile.opacityPercent,
      logoKey: profile.logoKey,
      profileVersion: profile.version,
    };
  }

  /** Validates gallery photos and freezes caption and shareable markup revision (C.5.8). */
  private async freezeGallery(
    tx: Transaction,
    org: string,
    projectId: string,
    items: { mediaId: string; caption: string | null }[],
  ) {
    const ids = items.map((i) => i.mediaId);
    const assets = await tx
      .select({
        id: mediaAssets.id,
        projectId: mediaAssets.projectId,
        kind: mediaAssets.kind,
        status: mediaAssets.status,
        archivedAt: mediaAssets.archivedAt,
        caption: mediaAssets.caption,
      })
      .from(mediaAssets)
      .where(and(eq(mediaAssets.organizationId, org), inArray(mediaAssets.id, ids)));
    const previews = new Set(
      (
        await tx
          .select({ assetId: mediaVariants.assetId })
          .from(mediaVariants)
          .where(
            and(
              eq(mediaVariants.organizationId, org),
              inArray(mediaVariants.assetId, ids),
              eq(mediaVariants.purpose, 'preview'),
            ),
          )
      ).map((v) => v.assetId),
    );
    const markup = await exportMarkup(tx, org, ids);

    const errors: { path: string; code: string; message: string }[] = [];
    const seen = new Set<string>();
    const frozen = items.map((item, index) => {
      const a = assets.find((x) => x.id === item.mediaId);
      if (seen.has(item.mediaId)) {
        errors.push({
          path: `body.items.${index}`,
          code: 'duplicate_item',
          message: 'This photo is already in the gallery',
        });
      } else if (
        !a ||
        a.projectId !== projectId ||
        a.kind !== 'photo' ||
        a.status !== 'ready' ||
        a.archivedAt ||
        !previews.has(a.id)
      ) {
        errors.push({
          path: `body.items.${index}`,
          code: 'invalid_item',
          message: 'Choose a ready photo of this project',
        });
      }
      seen.add(item.mediaId);
      const latest = markup.get(item.mediaId);
      // Customers get the blurred copy or nothing, never the preview (VIS-009).
      const redaction = latest?.redaction;
      if (redaction?.status === 'pending') {
        errors.push({
          path: `body.items.${index}`,
          code: 'redaction_pending',
          message: 'A blurred copy of this photo is still being made. Try again in a moment',
        });
      } else if (redaction?.status === 'failed') {
        errors.push({
          path: `body.items.${index}`,
          code: 'redaction_failed',
          message: 'The blurred copy of this photo could not be made. Save its markup again',
        });
      }
      return {
        assetId: item.mediaId,
        caption: item.caption ?? a?.caption ?? '',
        annotationRevision: latest?.shareable ? latest.revision : null,
        redactionRevision: redaction ? redaction.revision : null,
      };
    });
    if (errors.length > 0) throw new RequestValidationError(errors);
    return frozen;
  }

  // ---- Recipients ----------------------------------------------------------------------------

  private clientHash() {
    const ip = currentRequestContext()?.ipAddress;
    return ip ? createHmac('sha256', this.config.authSecret).update(ip).digest('hex') : null;
  }

  /**
   * Checks a token and passcode and logs the attempt, allowed or not (C.5.8). Denied attempts
   * are committed before the error is returned, so they always reach the access history.
   */
  private async open<T>(
    input: PublicShareLookupInput,
    outcome: Extract<ShareAccessOutcome, 'viewed' | 'downloaded' | 'signed'>,
    serve: (tx: Transaction, link: LinkRow) => Promise<T>,
  ): Promise<T> {
    const lookup = await this.database.db.execute<{ organization_id: string; link_id: string }>(
      sql`select * from share_link_lookup(${hashToken(input.token)})`,
    );
    const found = lookup.rows[0];
    if (!found) throw linkNotFound();
    const org = found.organization_id;
    const clientHash = this.clientHash();
    const limitKey = `share-passcode:${found.link_id}:${clientHash ?? 'unknown'}`;

    const result = await withTenant(this.database.db, { organizationId: org }, async (tx) => {
      const [link] = await tx
        .select()
        .from(shareLinks)
        .where(and(eq(shareLinks.organizationId, org), eq(shareLinks.id, found.link_id)))
        .for('update');
      if (!link) return { error: linkNotFound() };
      const log = (o: ShareAccessOutcome) =>
        tx.insert(shareAccessEvents).values({
          organizationId: org,
          linkId: link.id,
          outcome: o,
          clientHash,
          userAgent: currentRequestContext()?.userAgent?.slice(0, 300) ?? null,
        });
      const state = shareLinkState(link, new Date());
      if (state !== 'active') {
        await log(state === 'revoked' ? 'denied_revoked' : 'denied_expired');
        return {
          error: new ApiError(
            404,
            state === 'revoked' ? 'link_revoked' : 'link_expired',
            state === 'revoked'
              ? 'This link was turned off. Ask the business for a new one.'
              : 'This link has expired. Ask the business for a new one.',
          ),
        };
      }
      if (link.passcodeHash) {
        if (await this.limiter.exceeded(limitKey, PASSCODE_ATTEMPTS)) {
          return {
            error: new ApiError(429, 'rate_limited', 'Too many attempts. Try again later.', {
              retryAfterSeconds: PASSCODE_WINDOW_SECONDS,
            }),
          };
        }
        if (!input.passcode) {
          return {
            error: new ApiError(403, 'passcode_required', 'Enter the passcode you were given.'),
          };
        }
        if (!(await passcodeMatches(input.passcode, link.passcodeHash))) {
          await log('denied_passcode');
          await this.limiter.hit(limitKey, PASSCODE_ATTEMPTS, PASSCODE_WINDOW_SECONDS);
          return {
            error: new ApiError(403, 'passcode_incorrect', 'That passcode is not right.'),
          };
        }
      }
      const value = await serve(tx, link);
      await log(outcome);
      await tx
        .update(shareLinks)
        .set({ lastAccessedAt: sql`now()`, accessCount: sql`${shareLinks.accessCount} + 1` })
        .where(and(eq(shareLinks.organizationId, org), eq(shareLinks.id, link.id)));
      return { value };
    });
    if ('error' in result) throw result.error;
    return result.value;
  }

  /** The approved (or since superseded) revision a report link shows. */
  private async sharedRevision(tx: Transaction, link: LinkRow) {
    const [row] = await tx
      .select({ revision: reportRevisions, title: projectReports.title })
      .from(reportRevisions)
      .innerJoin(
        projectReports,
        and(
          eq(projectReports.organizationId, reportRevisions.organizationId),
          eq(projectReports.id, reportRevisions.reportId),
        ),
      )
      .where(
        and(
          eq(reportRevisions.organizationId, link.organizationId),
          eq(reportRevisions.id, link.reportRevisionId!),
        ),
      );
    if (!row || !['approved', 'superseded'].includes(row.revision.state)) throw linkNotFound();
    return row;
  }

  publicView(input: PublicShareLookupInput): Promise<PublicShare> {
    return this.open(input, 'viewed', (tx, link) => this.view(tx, link));
  }

  private async view(tx: Transaction, link: LinkRow): Promise<PublicShare> {
    const base = {
      kind: link.kind,
      title: link.title,
      expiresAt: link.expiresAt.toISOString(),
    };
    if (link.kind === 'report') {
      const { revision } = await this.sharedRevision(tx, link);
      const report = await presentReportContent(
        this.storage,
        revision.content as StoredReportContent,
      );
      const { address: _address, ...business } = report.business;
      return {
        ...base,
        business,
        report,
        gallery: null,
        signature: await this.signatureRequest(tx, link, revision),
      };
    }
    return { ...base, ...(await this.gallery(tx, link)), report: null, signature: null };
  }

  /** VIS-025: what the recipient is asked to sign, and whether they already have. */
  private async signatureRequest(
    tx: Transaction,
    link: LinkRow,
    revision: { state: string; pdfSha256: string | null },
  ): Promise<PublicShare['signature']> {
    if (!link.signatureIntent) return null;
    const [signed] = await tx
      .select({ signerName: reportSignatures.signerName, signedAt: reportSignatures.signedAt })
      .from(reportSignatures)
      .where(
        and(
          eq(reportSignatures.organizationId, link.organizationId),
          eq(reportSignatures.shareLinkId, link.id),
        ),
      );
    return {
      intent: link.signatureIntent,
      statement: REPORT_SIGNATURE_STATEMENTS[link.signatureIntent],
      consentText: REPORT_SIGNATURE_CONSENT,
      open: revision.state === 'approved' && revision.pdfSha256 !== null,
      signed: signed
        ? { signerName: signed.signerName, signedAt: signed.signedAt.toISOString() }
        : null,
    };
  }

  /**
   * VIS-025: the recipient signs the shared report, once per link, with the link's intent and the
   * standard statement. The PDF hash, consent wording, IP address and user agent are recorded.
   */
  publicSign(input: PublicShareSignInput): Promise<PublicShare> {
    return this.open(input, 'signed', async (tx, link) => {
      if (link.kind !== 'report' || !link.signatureIntent) {
        throw new ApiError(
          409,
          'signature_not_requested',
          'This link does not ask for a signature.',
        );
      }
      const { revision } = await this.sharedRevision(tx, link);
      const request = await this.signatureRequest(tx, link, revision);
      if (request!.signed) {
        throw new ApiError(
          409,
          'already_signed',
          'This report has already been signed through this link.',
        );
      }
      if (!request!.open) {
        throw new ApiError(
          409,
          'revision_replaced',
          'The business has replaced this report with a newer version. Ask them for a new link.',
        );
      }
      const image = Buffer.from(input.imagePng, 'base64');
      if (image.length < 64 || image.length > 300_000 || !image.subarray(0, 8).equals(PNG_MAGIC)) {
        throw new RequestValidationError([
          { path: 'body.imagePng', code: 'invalid_image', message: 'Sign in the box first.' },
        ]);
      }
      const imageSha256 = createHash('sha256').update(image).digest('hex');
      const context = currentRequestContext();
      const [row] = await tx
        .insert(reportSignatures)
        .values({
          organizationId: link.organizationId,
          reportId: revision.reportId,
          revisionId: revision.id,
          revision: revision.revision,
          documentSha256: revision.pdfSha256!,
          signerName: input.signerName,
          signerRole: 'customer',
          intent: link.signatureIntent,
          statement: request!.statement,
          consentText: REPORT_SIGNATURE_CONSENT,
          imagePng: image,
          imageSha256,
          shareLinkId: link.id,
          ipAddress: context?.ipAddress ?? null,
          userAgent: context?.userAgent?.slice(0, 500) ?? null,
        })
        .returning({ id: reportSignatures.id });
      await recordAuditEvent(tx, {
        organizationId: link.organizationId,
        actor: { type: 'customer' },
        action: 'report.signed',
        entityType: 'report',
        entityId: revision.reportId,
        request: context,
        metadata: {
          projectId: link.projectId,
          revision: revision.revision,
          signatureId: row!.id,
          shareLinkId: link.id,
          signerName: input.signerName,
          intent: link.signatureIntent,
          documentSha256: revision.pdfSha256,
          imageSha256,
        },
      });
      return this.view(tx, link);
    });
  }

  private async gallery(tx: Transaction, link: LinkRow) {
    const org = link.organizationId;
    const [facts] = await tx
      .select({
        name: organizations.displayName,
        locale: organizations.locale,
        timezone: organizations.timezone,
        dateFormat: organizationSettings.dateFormat,
        timeFormat: organizationSettings.timeFormat,
        email: organizationSettings.contactEmail,
        phone: organizationSettings.contactPhone,
        logoKey: organizationSettings.logoKey,
      })
      .from(organizations)
      .innerJoin(organizationSettings, eq(organizationSettings.organizationId, organizations.id))
      .where(eq(organizations.id, org));
    const rows = await tx
      .select({
        assetId: shareLinkMedia.assetId,
        caption: shareLinkMedia.caption,
        annotationRevision: shareLinkMedia.annotationRevision,
        redactionRevision: shareLinkMedia.redactionRevision,
        width: mediaAssets.width,
        height: mediaAssets.height,
        capturedAt: mediaAssets.capturedAt,
        previewKey: mediaVariants.objectKey,
        redactionKey: mediaRedactions.objectKey,
        redactionStatus: mediaRedactions.status,
        markKey: shareLinkWatermarks.objectKey,
        markStatus: shareLinkWatermarks.status,
        markWidth: shareLinkWatermarks.width,
        markHeight: shareLinkWatermarks.height,
      })
      .from(shareLinkMedia)
      .innerJoin(
        mediaAssets,
        and(
          eq(mediaAssets.organizationId, shareLinkMedia.organizationId),
          eq(mediaAssets.id, shareLinkMedia.assetId),
        ),
      )
      .innerJoin(
        mediaVariants,
        and(
          eq(mediaVariants.organizationId, shareLinkMedia.organizationId),
          eq(mediaVariants.assetId, shareLinkMedia.assetId),
          eq(mediaVariants.purpose, 'preview'),
        ),
      )
      .leftJoin(
        mediaRedactions,
        and(
          eq(mediaRedactions.organizationId, shareLinkMedia.organizationId),
          eq(mediaRedactions.assetId, shareLinkMedia.assetId),
          eq(mediaRedactions.revision, shareLinkMedia.redactionRevision),
        ),
      )
      .leftJoin(
        shareLinkWatermarks,
        and(
          eq(shareLinkWatermarks.organizationId, shareLinkMedia.organizationId),
          eq(shareLinkWatermarks.linkId, shareLinkMedia.linkId),
          eq(shareLinkWatermarks.assetId, shareLinkMedia.assetId),
        ),
      )
      .where(
        and(
          eq(shareLinkMedia.organizationId, org),
          eq(shareLinkMedia.linkId, link.id),
          // Photos archived since sharing stop showing (least privilege).
          isNull(mediaAssets.archivedAt),
          eq(mediaAssets.status, 'ready'),
        ),
      )
      .orderBy(asc(shareLinkMedia.position));
    // A blurred photo is shown only as its blurred copy (VIS-009); frozen copies are ready, so
    // this only guards against a copy that is somehow missing.
    // A watermarked gallery shows only the logo copies (VIS-010): a photo whose copy is not made
    // yet is held back and counted, never shown without the logo.
    const marked = link.watermark !== null;
    const preparing = marked ? rows.filter((r) => r.markStatus === 'pending').length : 0;
    const items = rows.flatMap((r) =>
      marked
        ? r.markStatus === 'ready' && r.markKey
          ? [{ ...r, imageKey: r.markKey, width: r.markWidth, height: r.markHeight }]
          : []
        : r.redactionRevision === null
          ? [{ ...r, imageKey: r.previewKey }]
          : r.redactionStatus === 'ready' && r.redactionKey
            ? [{ ...r, imageKey: r.redactionKey }]
            : [],
    );
    const pinned = items.filter((i) => i.annotationRevision !== null);
    const markup = pinned.length
      ? await tx
          .select({
            assetId: mediaAnnotationRevisions.assetId,
            revision: mediaAnnotationRevisions.revision,
            objects: mediaAnnotationRevisions.objects,
          })
          .from(mediaAnnotationRevisions)
          .where(
            and(
              eq(mediaAnnotationRevisions.organizationId, org),
              inArray(
                mediaAnnotationRevisions.assetId,
                pinned.map((p) => p.assetId),
              ),
            ),
          )
      : [];
    const logoUrl =
      facts!.logoKey && (await this.storage.head(facts!.logoKey))
        ? await this.storage.presignDownload(facts!.logoKey, VIEW_URL_SECONDS)
        : null;
    return {
      business: {
        name: facts!.name,
        email: facts!.email ?? null,
        phone: facts!.phone ?? null,
        logoUrl,
      },
      gallery: {
        locale: facts!.locale,
        timezone: facts!.timezone,
        dateFormat: facts!.dateFormat,
        timeFormat: facts!.timeFormat,
        items: await Promise.all(
          items.map(async (i) => ({
            caption: i.caption,
            photo: {
              mediaId: i.assetId,
              imageUrl: await this.storage.presignDownload(i.imageKey, VIEW_URL_SECONDS),
              width: i.width,
              height: i.height,
              capturedAt: i.capturedAt?.toISOString() ?? null,
              annotations: drawnShapes(
                (markup.find((m) => m.assetId === i.assetId && m.revision === i.annotationRevision)
                  ?.objects ?? []) as AnnotationObject[],
              ),
            },
          })),
        ),
        preparing,
      },
    };
  }

  async publicPdf(input: PublicShareLookupInput) {
    return this.open(input, 'downloaded', async (tx, link) => {
      if (link.kind !== 'report') {
        throw new ApiError(409, 'no_pdf', 'Photo galleries have no PDF.');
      }
      const { revision, title } = await this.sharedRevision(tx, link);
      return this.reports.readPdf(title, revision);
    });
  }
}
