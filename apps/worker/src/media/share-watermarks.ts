import type { Logger } from 'pino';
import { z } from 'zod';
import type { WatermarkProfile } from '@fsm/domain';
import {
  and,
  eq,
  mediaRedactions,
  mediaVariants,
  ne,
  recordAuditEvent,
  shareLinkMedia,
  shareLinkWatermarks,
  shareLinks,
  sql,
  withTenant,
  type Database,
} from '@fsm/database';
import type { DomainEventJob } from '../queues.js';
import type { MediaStore } from './storage.js';
import { drawWatermark } from './watermark.js';

const Payload = z.object({ linkId: z.uuid() });

/**
 * VIS-010: makes the watermarked copy of every photo of a gallery link shared with a watermark,
 * from the source the link froze (the preview, or the blurred copy for photos with blur areas)
 * and the link's frozen logo placement. Idempotent: only pending copies are made, under keys
 * fixed by link and photo, and a row is only moved on while it is still pending.
 */
export function createShareWatermarkProcessor(deps: { db: Database; store: MediaStore }) {
  const { db, store } = deps;
  return async (event: DomainEventJob, log: Logger) => {
    const { linkId } = Payload.parse(event.payload);
    const org = event.organizationId;
    const tenant = { organizationId: org };
    const loaded = await withTenant(db, tenant, async (tx) => {
      const [link] = await tx
        .select({
          watermark: shareLinks.watermark,
          projectId: shareLinks.projectId,
          live: sql<boolean>`${shareLinks.revokedAt} is null and ${shareLinks.expiresAt} > now()`,
        })
        .from(shareLinks)
        .where(and(eq(shareLinks.organizationId, org), eq(shareLinks.id, linkId)));
      // A link that is already off or expired needs no copies; its removal handles the rows.
      if (!link?.watermark || !link.live) return null;
      const items = await tx
        .select({
          assetId: shareLinkWatermarks.assetId,
          objectKey: shareLinkWatermarks.objectKey,
          previewKey: mediaVariants.objectKey,
          redactionRevision: shareLinkMedia.redactionRevision,
          redactionKey: mediaRedactions.objectKey,
          redactionStatus: mediaRedactions.status,
        })
        .from(shareLinkWatermarks)
        .innerJoin(
          shareLinkMedia,
          and(
            eq(shareLinkMedia.organizationId, shareLinkWatermarks.organizationId),
            eq(shareLinkMedia.linkId, shareLinkWatermarks.linkId),
            eq(shareLinkMedia.assetId, shareLinkWatermarks.assetId),
          ),
        )
        .leftJoin(
          mediaVariants,
          and(
            eq(mediaVariants.organizationId, shareLinkWatermarks.organizationId),
            eq(mediaVariants.assetId, shareLinkWatermarks.assetId),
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
        .where(
          and(
            eq(shareLinkWatermarks.organizationId, org),
            eq(shareLinkWatermarks.linkId, linkId),
            eq(shareLinkWatermarks.status, 'pending'),
          ),
        );
      return { link, items };
    });
    if (!loaded || loaded.items.length === 0) {
      log.info({ linkId }, 'no watermarked copies awaiting processing; skipped');
      return;
    }
    const { link, items } = loaded;
    const profile = link.watermark! as WatermarkProfile & { logoKey: string };

    let logo: Buffer | null = null;
    try {
      logo = await store.read(profile.logoKey);
    } catch (error) {
      log.warn({ linkId, err: error }, 'logo for a watermarked gallery could not be read');
    }

    let failed = 0;
    for (const item of items) {
      // A photo with blur areas is only ever shown as its blurred copy (VIS-009).
      const source =
        item.redactionRevision === null
          ? item.previewKey
          : item.redactionStatus === 'ready'
            ? item.redactionKey
            : null;
      let result: { width: number; height: number; size: number } | { failure: string };
      if (!logo) result = { failure: 'logo_unreadable' };
      else if (!source) result = { failure: 'source_missing' };
      else {
        const image = await store.read(source).catch(() => null);
        if (!image) result = { failure: 'source_missing' };
        else {
          try {
            const out = await drawWatermark(image, logo, profile);
            await store.write(item.objectKey, out.data, 'image/jpeg');
            result = { width: out.width, height: out.height, size: out.data.length };
          } catch (error) {
            log.warn({ linkId, assetId: item.assetId, err: error }, 'watermarked copy failed');
            result = { failure: 'unreadable_image' };
          }
        }
      }
      if ('failure' in result) failed++;
      const moved = await withTenant(db, tenant, (tx) =>
        tx
          .update(shareLinkWatermarks)
          .set(
            'failure' in result
              ? { status: 'failed', failureReason: result.failure, processedAt: sql`now()` }
              : {
                  status: 'ready',
                  width: result.width,
                  height: result.height,
                  sizeBytes: result.size,
                  processedAt: sql`now()`,
                },
          )
          .where(
            and(
              eq(shareLinkWatermarks.organizationId, org),
              eq(shareLinkWatermarks.linkId, linkId),
              eq(shareLinkWatermarks.assetId, item.assetId),
              eq(shareLinkWatermarks.status, 'pending'),
            ),
          )
          .returning({ assetId: shareLinkWatermarks.assetId }),
      );
      // The link was turned off while this copy was being made: do not leave it behind.
      if (moved.length === 0 && !('failure' in result)) {
        await store.remove(item.objectKey);
      }
    }
    if (failed > 0) {
      await withTenant(db, tenant, (tx) =>
        recordAuditEvent(tx, {
          organizationId: org,
          actor: { type: 'system' },
          action: 'share_link.watermark_failed',
          entityType: 'share_link',
          entityId: linkId,
          metadata: { projectId: link.projectId, failed, of: items.length },
        }),
      );
    }
    log.info(
      { linkId, made: items.length - failed, failed },
      'watermarked gallery copies processed',
    );
  };
}

/**
 * VIS-010: deletes the stored watermarked copies of a gallery link that was turned off or has
 * expired, and marks each row removed. Idempotent: rows already removed are skipped, and
 * deleting an object that is already gone is not an error.
 */
export function createShareWatermarkRemover(deps: { db: Database; store: MediaStore }) {
  const { db, store } = deps;
  return async (event: DomainEventJob, log: Logger) => {
    const { linkId } = Payload.parse(event.payload);
    const org = event.organizationId;
    const tenant = { organizationId: org };
    const rows = await withTenant(db, tenant, (tx) =>
      tx
        .select({ assetId: shareLinkWatermarks.assetId, objectKey: shareLinkWatermarks.objectKey })
        .from(shareLinkWatermarks)
        .where(
          and(
            eq(shareLinkWatermarks.organizationId, org),
            eq(shareLinkWatermarks.linkId, linkId),
            ne(shareLinkWatermarks.status, 'removed'),
          ),
        ),
    );
    for (const row of rows) {
      // Marked first, so a copy still being made sees the row gone and deletes its own object.
      await withTenant(db, tenant, (tx) =>
        tx
          .update(shareLinkWatermarks)
          .set({ status: 'removed', failureReason: null, processedAt: sql`now()` })
          .where(
            and(
              eq(shareLinkWatermarks.organizationId, org),
              eq(shareLinkWatermarks.linkId, linkId),
              eq(shareLinkWatermarks.assetId, row.assetId),
            ),
          ),
      );
      await store.remove(row.objectKey);
    }
    log.info({ linkId, removed: rows.length }, 'watermarked gallery copies removed');
  };
}
