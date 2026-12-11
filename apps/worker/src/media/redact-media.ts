import type { Logger } from 'pino';
import sharp, { type OverlayOptions } from 'sharp';
import { z } from 'zod';
import {
  REDACTION_CELLS,
  REDACTION_MARGIN_PX,
  redactionBox,
  redactionCells,
  type RedactionRegion,
} from '@fsm/domain';
import {
  and,
  eq,
  mediaAssets,
  mediaRedactions,
  recordAuditEvent,
  sql,
  withTenant,
  type Database,
} from '@fsm/database';
import type { DomainEventJob } from '../queues.js';
import { RECIPES } from './process-media.js';
import type { MediaStore } from './storage.js';

const Payload = z.object({ mediaId: z.uuid(), revision: z.int().min(1) });

/** How the derivative is made; recorded on the redaction for provenance (C.10). */
const RECIPE = {
  ...RECIPES.preview,
  source: 'original',
  autoOrient: true,
  flatten: '#ffffff',
  metadata: 'stripped',
  method: 'average-and-smooth',
  cells: REDACTION_CELLS,
  marginPx: REDACTION_MARGIN_PX,
} as const;

/**
 * Makes the preview of `original` with every region destroyed (VIS-009): each box is averaged
 * down to a few cells, scaled back up and smoothed, so it reads as a heavy blur and nothing it
 * hid is in the result. Transparency is flattened first, so no pixel of the photo can show
 * through a blurred area.
 */
export async function redactPhoto(original: Buffer, regions: RedactionRegion[]) {
  const { data, info } = await sharp(original)
    .rotate()
    .resize(RECIPE.width, RECIPE.height, { fit: RECIPE.fit, withoutEnlargement: true })
    .flatten({ background: RECIPE.flatten })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const raw = { width: info.width, height: info.height, channels: info.channels };
  const patches: OverlayOptions[] = [];
  for (const region of regions) {
    const box = redactionBox(region, info.width, info.height);
    if (!box) continue;
    const cells = redactionCells(box);
    const averaged = await sharp(data, { raw })
      .extract(box)
      .resize(cells.width, cells.height, { fit: 'fill' })
      .raw()
      .toBuffer();
    const cell = Math.max(box.width / cells.width, box.height / cells.height);
    const patch = await sharp(averaged, { raw: { ...cells, channels: info.channels } })
      .resize(box.width, box.height, { fit: 'fill', kernel: 'cubic' })
      .blur(Math.min(100, Math.max(0.3, cell / 3)))
      .raw()
      .toBuffer();
    patches.push({
      input: patch,
      raw: { width: box.width, height: box.height, channels: info.channels },
      left: box.left,
      top: box.top,
    });
  }
  return sharp(data, { raw })
    .composite(patches)
    .webp({ quality: RECIPE.quality })
    .toBuffer({ resolveWithObject: true });
}

/**
 * Makes the redacted derivative of a markup revision (C.5.3, C.10) from the untouched original.
 * Idempotent: only a pending redaction is made, under a key fixed by the revision, and the row
 * is only moved on while it is still pending.
 */
export function createRedactionProcessor(deps: { db: Database; store: MediaStore }) {
  const { db, store } = deps;
  return async (event: DomainEventJob, log: Logger) => {
    const { mediaId, revision } = Payload.parse(event.payload);
    const tenant = { organizationId: event.organizationId };
    const org = tenant.organizationId;
    const where = and(
      eq(mediaRedactions.organizationId, org),
      eq(mediaRedactions.assetId, mediaId),
      eq(mediaRedactions.revision, revision),
    );
    const [row] = await withTenant(db, tenant, (tx) =>
      tx
        .select({
          redaction: mediaRedactions,
          originalKey: mediaAssets.objectKey,
          fileName: mediaAssets.originalFilename,
          projectId: mediaAssets.projectId,
        })
        .from(mediaRedactions)
        .innerJoin(
          mediaAssets,
          and(
            eq(mediaAssets.organizationId, mediaRedactions.organizationId),
            eq(mediaAssets.id, mediaRedactions.assetId),
          ),
        )
        .where(where),
    );
    if (!row || row.redaction.status !== 'pending') {
      log.info({ mediaId, revision }, 'redaction not awaiting processing; skipped');
      return;
    }

    let result: { width: number; height: number; size: number } | { failure: string };
    try {
      const { data, info } = await redactPhoto(
        await store.read(row.originalKey),
        row.redaction.regions,
      );
      await store.write(row.redaction.objectKey, data, 'image/webp');
      result = { width: info.width, height: info.height, size: data.length };
    } catch (error) {
      log.warn({ mediaId, revision, err: error }, 'photo could not be redacted');
      result = { failure: 'unreadable_image' };
    }

    await withTenant(db, tenant, async (tx) => {
      const [current] = await tx
        .select({ status: mediaRedactions.status })
        .from(mediaRedactions)
        .where(where)
        .for('update');
      if (current?.status !== 'pending') return;
      if ('failure' in result) {
        await tx
          .update(mediaRedactions)
          .set({ status: 'failed', failureReason: result.failure, processedAt: sql`now()` })
          .where(where);
        await recordAuditEvent(tx, {
          organizationId: org,
          actor: { type: 'system' },
          action: 'media.redaction_failed',
          entityType: 'media',
          entityId: mediaId,
          metadata: {
            projectId: row.projectId,
            fileName: row.fileName,
            revision,
            reason: result.failure,
          },
        });
      } else {
        await tx
          .update(mediaRedactions)
          .set({
            status: 'ready',
            width: result.width,
            height: result.height,
            sizeBytes: result.size,
            settings: RECIPE,
            processedAt: sql`now()`,
          })
          .where(where);
      }
    });
    log.info(
      { mediaId, revision, status: 'failure' in result ? 'failed' : 'ready' },
      'redaction processed',
    );
  };
}
