import { createHash } from 'node:crypto';
import type { Logger } from 'pino';
import sharp from 'sharp';
import { z } from 'zod';
import { mediaObjectKey } from '@fsm/domain';
import {
  and,
  eq,
  mediaAssets,
  mediaVariants,
  recordAuditEvent,
  sql,
  withTenant,
  type Database,
} from '@fsm/database';
import type { DomainEventJob } from '../queues.js';
import type { MediaStore } from './storage.js';

const Payload = z.object({ mediaId: z.uuid() });

/** Derivative recipes; recorded on each variant for provenance (C.10). */
export const RECIPES = {
  thumbnail: { width: 480, height: 480, fit: 'inside', format: 'webp', quality: 78 },
  preview: { width: 1920, height: 1920, fit: 'inside', format: 'webp', quality: 82 },
} as const;

/** Browsers without a decoder for these get the original only. */
const NO_DERIVATIVES = new Set(['image/heic']);

interface Derivative {
  purpose: keyof typeof RECIPES;
  key: string;
  body: Buffer;
  width: number;
  height: number;
}

/**
 * C.10 media pipeline, after the API has confirmed an upload: verify the stored bytes against
 * the declared SHA-256, then make WebP thumbnail and preview derivatives of photos. Derivatives
 * are re-encoded pixels only, so EXIF (including GPS) never reaches them. Idempotent: an asset
 * that is no longer `processing` is skipped, and derivatives are upserted.
 */
export function createMediaProcessor(deps: { db: Database; store: MediaStore }) {
  const { db, store } = deps;
  return async (event: DomainEventJob, log: Logger) => {
    const { mediaId } = Payload.parse(event.payload);
    const tenant = { organizationId: event.organizationId };
    const [asset] = await withTenant(db, tenant, (tx) =>
      tx
        .select()
        .from(mediaAssets)
        .where(
          and(eq(mediaAssets.organizationId, tenant.organizationId), eq(mediaAssets.id, mediaId)),
        ),
    );
    if (!asset || asset.status !== 'processing') {
      log.info({ mediaId }, 'media not awaiting processing; skipped');
      return;
    }

    let failure: string | null = null;
    let dimensions: { width: number; height: number } | null = null;
    const derivatives: Derivative[] = [];

    if (asset.kind === 'photo') {
      const bytes = await store.read(asset.objectKey);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      if (sha256 !== asset.checksumSha256 || bytes.length !== asset.sizeBytes) {
        failure = 'checksum_mismatch';
      } else if (!NO_DERIVATIVES.has(asset.contentType)) {
        try {
          const meta = await sharp(bytes).metadata();
          dimensions = {
            width: meta.autoOrient?.width ?? meta.width,
            height: meta.autoOrient?.height ?? meta.height,
          };
          for (const purpose of ['thumbnail', 'preview'] as const) {
            const recipe = RECIPES[purpose];
            const { data, info } = await sharp(bytes)
              .rotate()
              .resize(recipe.width, recipe.height, { fit: recipe.fit, withoutEnlargement: true })
              .webp({ quality: recipe.quality })
              .toBuffer({ resolveWithObject: true });
            derivatives.push({
              purpose,
              key: mediaObjectKey(asset.organizationId, asset.id, `${purpose}.webp`),
              body: data,
              width: info.width,
              height: info.height,
            });
          }
        } catch (error) {
          log.warn({ mediaId, err: error }, 'photo could not be decoded');
          failure = 'unreadable_image';
        }
      }
    } else {
      const { sha256, size } = await store.hash(asset.objectKey);
      if (sha256 !== asset.checksumSha256 || size !== asset.sizeBytes)
        failure = 'checksum_mismatch';
    }

    for (const d of derivatives) await store.write(d.key, d.body, 'image/webp');

    await withTenant(db, tenant, async (tx) => {
      const [current] = await tx
        .select({ status: mediaAssets.status })
        .from(mediaAssets)
        .where(
          and(eq(mediaAssets.organizationId, tenant.organizationId), eq(mediaAssets.id, mediaId)),
        )
        .for('update');
      if (current?.status !== 'processing') return;
      for (const d of derivatives) {
        await tx
          .insert(mediaVariants)
          .values({
            organizationId: tenant.organizationId,
            assetId: mediaId,
            purpose: d.purpose,
            objectKey: d.key,
            contentType: 'image/webp',
            width: d.width,
            height: d.height,
            sizeBytes: d.body.length,
            settings: { ...RECIPES[d.purpose], autoOrient: true, metadata: 'stripped' },
          })
          .onConflictDoUpdate({
            target: [mediaVariants.organizationId, mediaVariants.assetId, mediaVariants.purpose],
            set: {
              objectKey: d.key,
              width: d.width,
              height: d.height,
              sizeBytes: d.body.length,
              updatedAt: sql`now()`,
            },
          });
      }
      await tx
        .update(mediaAssets)
        .set(
          failure
            ? { status: 'failed', failureReason: failure, processedAt: sql`now()` }
            : {
                status: 'ready',
                processedAt: sql`now()`,
                ...(dimensions ?? {}),
              },
        )
        .where(
          and(eq(mediaAssets.organizationId, tenant.organizationId), eq(mediaAssets.id, mediaId)),
        );
      if (failure) {
        await recordAuditEvent(tx, {
          organizationId: tenant.organizationId,
          actor: { type: 'system' },
          action: 'media.processing_failed',
          entityType: 'media',
          entityId: mediaId,
          metadata: {
            projectId: asset.projectId,
            reason: failure,
            fileName: asset.originalFilename,
          },
        });
      }
    });
    log.info({ mediaId, status: failure ? 'failed' : 'ready', failure }, 'media processed');
  };
}
