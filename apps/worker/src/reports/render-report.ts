import { createHash } from 'node:crypto';
import type { Logger } from 'pino';
import sharp from 'sharp';
import { z } from 'zod';
import { REPORT_TEMPLATE_LABELS, type ReportTemplate, type WatermarkProfile } from '@fsm/domain';
import {
  and,
  eq,
  recordAuditEvent,
  reportRevisions,
  withTenant,
  type Database,
} from '@fsm/database';
import type { DomainEventJob } from '../queues.js';
import type { MediaStore } from '../media/storage.js';
import { drawWatermark } from '../media/watermark.js';
import {
  renderReportPdf,
  type PrintImage,
  type PrintPhoto,
  type PrintableReport,
} from './report-pdf.js';

const Payload = z.object({ revisionId: z.uuid() });

/** The frozen revision content as the API stores it (storage keys, not URLs). */
type StoredPhoto = PrintPhoto & {
  imageKey: string | null;
  width: number | null;
  height: number | null;
};
type StoredContent = Omit<PrintableReport, 'templateLabel' | 'items'> & {
  template: ReportTemplate;
  business: PrintableReport['business'] & { logoKey: string | null };
  /** VIS-010: logo placement frozen at generation; absent or null for no watermark. */
  watermark?: WatermarkProfile | null;
  items: (
    | { kind: 'photo'; caption: string; photo: StoredPhoto }
    | { kind: 'comparison'; caption: string; before: StoredPhoto; after: StoredPhoto }
  )[];
};

/** Longest side of an embedded photo: sharp enough for print, small enough to mail. */
const PRINT_WIDTH = 1400;

export const reportPdfKey = (organizationId: string, reportId: string, revision: number) =>
  `organizations/${organizationId}/reports/${reportId}/r${revision}.pdf`;

/**
 * Renders an approved-to-be revision's frozen content to PDF (VIS-021). Preview variants are
 * WebP, which PDF cannot embed, so each is re-encoded to JPEG. Idempotent: only a `pending`
 * revision is rendered, and the result is written under a key derived from the revision.
 * A render failure is recorded on the revision rather than retried forever.
 */
export function createReportRenderer(deps: { db: Database; store: MediaStore }) {
  const { db, store } = deps;
  return async (event: DomainEventJob, log: Logger) => {
    const { revisionId } = Payload.parse(event.payload);
    const tenant = { organizationId: event.organizationId };
    const org = tenant.organizationId;
    const where = and(eq(reportRevisions.organizationId, org), eq(reportRevisions.id, revisionId));
    const [row] = await withTenant(db, tenant, (tx) =>
      tx.select().from(reportRevisions).where(where),
    );
    if (!row || row.pdfStatus !== 'pending') {
      log.info({ revisionId }, 'report revision not awaiting rendering; skipped');
      return;
    }
    const content = row.content as StoredContent;

    let result: { key: string; body: Buffer } | { failure: string };
    try {
      const images = new Map<string, PrintImage>();
      const photos = content.items.flatMap((i) =>
        i.kind === 'photo' ? [i.photo] : [i.before, i.after],
      );
      // A watermarked report never goes out without its logo: a missing logo fails the render.
      let watermarkLogo: Buffer | null = null;
      if (content.watermark) {
        watermarkLogo = content.business.logoKey
          ? await store.read(content.business.logoKey).catch(() => null)
          : null;
        if (!watermarkLogo?.length) throw new Error('watermark logo unavailable');
      }
      for (const p of photos) {
        if (images.has(p.mediaId)) continue;
        if (!p.imageKey) throw new Error(`photo ${p.mediaId} has no preview`);
        const printed = await sharp(await store.read(p.imageKey))
          .resize({
            width: PRINT_WIDTH,
            height: PRINT_WIDTH,
            fit: 'inside',
            withoutEnlargement: true,
          })
          .flatten({ background: '#ffffff' })
          .jpeg({ quality: 82 })
          .toBuffer({ resolveWithObject: true });
        const image: PrintImage = {
          data: printed.data,
          width: printed.info.width,
          height: printed.info.height,
        };
        images.set(
          p.mediaId,
          content.watermark && watermarkLogo
            ? await drawWatermark(image.data, watermarkLogo, content.watermark)
            : image,
        );
      }
      let logo: PrintImage | null = null;
      if (content.business.logoKey) {
        try {
          const { data, info } = await sharp(await store.read(content.business.logoKey))
            .resize({ width: 600, height: 200, fit: 'inside', withoutEnlargement: true })
            .png()
            .toBuffer({ resolveWithObject: true });
          logo = { data, width: info.width, height: info.height };
        } catch (error) {
          // A missing or unreadable logo must not block the report.
          log.warn({ err: error }, 'report logo unavailable; rendering without it');
        }
      }
      const body = await renderReportPdf(
        { ...content, templateLabel: REPORT_TEMPLATE_LABELS[content.template] ?? 'Photo report' },
        images,
        logo,
      );
      const key = reportPdfKey(org, row.reportId, row.revision);
      await store.write(key, body, 'application/pdf');
      result = { key, body };
    } catch (error) {
      log.error({ err: error, revisionId }, 'report rendering failed');
      result = { failure: error instanceof Error ? error.message.slice(0, 300) : 'render_failed' };
    }

    await withTenant(db, tenant, async (tx) => {
      const [current] = await tx
        .select({ pdfStatus: reportRevisions.pdfStatus })
        .from(reportRevisions)
        .where(where)
        .for('update');
      if (current?.pdfStatus !== 'pending') return;
      if ('failure' in result) {
        await tx
          .update(reportRevisions)
          .set({ pdfStatus: 'failed', pdfFailure: result.failure })
          .where(where);
      } else {
        await tx
          .update(reportRevisions)
          .set({
            pdfStatus: 'ready',
            pdfKey: result.key,
            pdfSha256: createHash('sha256').update(result.body).digest('hex'),
            pdfSizeBytes: result.body.length,
            pdfFailure: null,
          })
          .where(where);
      }
      await recordAuditEvent(tx, {
        organizationId: org,
        actor: { type: 'system' },
        action: 'failure' in result ? 'report.render_failed' : 'report.rendered',
        entityType: 'report',
        entityId: row.reportId,
        metadata: {
          revision: row.revision,
          ...('failure' in result ? { reason: result.failure } : { sizeBytes: result.body.length }),
        },
      });
    });
    log.info({ revisionId, status: 'failure' in result ? 'failed' : 'ready' }, 'report rendered');
  };
}
