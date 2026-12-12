import type { Logger } from 'pino';
import { z } from 'zod';
import { normalizeScanText } from '@fsm/domain';
import {
  and,
  eq,
  mediaAssets,
  mediaTextScans,
  mediaVariants,
  sql,
  withTenant,
  type Database,
} from '@fsm/database';
import type { DomainEventJob } from '../queues.js';
import type { MediaStore } from './storage.js';
import type { TextRecognizer } from './ocr.js';

const Payload = z.object({ mediaId: z.uuid(), attempt: z.int().min(1) });

/**
 * VIS-008: reads the text in a photo's preview and stores it as the photo's current reading,
 * replacing any corrections (a rescan is a fresh start). Only the attempt the event names is
 * filled, and only while it is pending, so a late or repeated event changes nothing.
 */
export function createTextScanProcessor(deps: {
  db: Database;
  store: MediaStore;
  recognizer: TextRecognizer;
}) {
  const { db, store, recognizer } = deps;
  return async (event: DomainEventJob, log: Logger) => {
    const { mediaId, attempt } = Payload.parse(event.payload);
    const org = event.organizationId;
    const tenant = { organizationId: org };
    const [row] = await withTenant(db, tenant, (tx) =>
      tx
        .select({
          status: mediaTextScans.status,
          attempt: mediaTextScans.attempt,
          previewKey: mediaVariants.objectKey,
          archivedAt: mediaAssets.archivedAt,
        })
        .from(mediaTextScans)
        .innerJoin(
          mediaAssets,
          and(
            eq(mediaAssets.organizationId, mediaTextScans.organizationId),
            eq(mediaAssets.id, mediaTextScans.assetId),
          ),
        )
        .leftJoin(
          mediaVariants,
          and(
            eq(mediaVariants.organizationId, mediaTextScans.organizationId),
            eq(mediaVariants.assetId, mediaTextScans.assetId),
            eq(mediaVariants.purpose, 'preview'),
          ),
        )
        .where(and(eq(mediaTextScans.organizationId, org), eq(mediaTextScans.assetId, mediaId))),
    );
    if (!row || row.status !== 'pending' || row.attempt !== attempt) {
      log.info({ mediaId, attempt }, 'text scan no longer pending; skipped');
      return;
    }

    let result: { text: string; confidence: number } | { failure: string };
    const image = row.previewKey ? await store.read(row.previewKey).catch(() => null) : null;
    if (!image) result = { failure: 'source_missing' };
    else {
      try {
        const read = await recognizer.recognize(image);
        result = {
          text: normalizeScanText(read.text),
          confidence: Math.min(100, Math.max(0, read.confidence)),
        };
      } catch (error) {
        log.warn({ mediaId, err: error }, 'text scan failed');
        result = { failure: 'unreadable_image' };
      }
    }

    await withTenant(db, tenant, (tx) =>
      tx
        .update(mediaTextScans)
        .set(
          'failure' in result
            ? { status: 'failed', failureReason: result.failure, processedAt: sql`now()` }
            : {
                status: 'ready',
                engine: recognizer.engine,
                rawText: result.text,
                text: result.text,
                confidence: result.confidence,
                failureReason: null,
                editedByUserId: null,
                editedAt: null,
                processedAt: sql`now()`,
                version: sql`${mediaTextScans.version} + 1`,
              },
        )
        .where(
          and(
            eq(mediaTextScans.organizationId, org),
            eq(mediaTextScans.assetId, mediaId),
            eq(mediaTextScans.attempt, attempt),
            eq(mediaTextScans.status, 'pending'),
          ),
        ),
    );
    log.info(
      'failure' in result
        ? { mediaId, failure: result.failure }
        : { mediaId, characters: result.text.length, confidence: result.confidence },
      'text scan processed',
    );
  };
}
