import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import type {
  ChecklistFieldInput as ChecklistField,
  ChecklistRun,
  Signature,
} from '@fsm/contracts';
import type { DisplayFormatter } from '@fsm/domain';

const FONT = fileURLToPath(new URL('../../../assets/fonts/DejaVuSans.ttf', import.meta.url));
const FONT_BOLD = fileURLToPath(
  new URL('../../../assets/fonts/DejaVuSans-Bold.ttf', import.meta.url),
);

const MARGIN = 50;
const MUTED = '#555555';
const RULE = '#dddddd';
const PHOTO = 150;
const PHOTO_GAP = 12;

/** One evidence photo as printed: a JPEG, or the reason it is left out. */
export interface PrintPhoto {
  fileName: string;
  capturedAt: string | null;
  image: { data: Buffer; width: number; height: number } | null;
  /** Why no image is printed, e.g. a blur that is not ready yet. */
  withheld: string | null;
}

export interface ChecklistPrint {
  businessName: string;
  run: ChecklistRun;
  job: { number: string; title: string; status: string };
  customer: string;
  location: string;
  project: { id: string; name: string };
  /** The visit's window, or a note that it is not scheduled; null for a job-wide checklist. */
  visit: string | null;
  photos: Map<string, PrintPhoto>;
  /** Signatures of the run's visit, or of the whole job for a job-wide checklist. */
  signatures: (Signature & { png: Buffer })[];
  generatedAt: Date;
  generatedBy: string;
  dates: DisplayFormatter;
}

const SIGNER_ROLE_LABELS: Record<Signature['signerRole'], string> = {
  customer: 'Customer',
  site_contact: 'Site contact',
  other: 'Other',
};

/** The printed answer of a field, or null when it has none. */
export function printedAnswer(
  field: ChecklistField,
  value: ChecklistRun['responses'][number]['value'] | undefined,
  dates: DisplayFormatter,
): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (Array.isArray(value)) return value.length ? value.join(', ') : null;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (field.type === 'date' && typeof value === 'string') return dates.day(value, 'long');
  return String(value);
}

/**
 * VIS-017: the checklist as a PDF: every field with its answer, exception or gap, the evidence
 * photos, the signatures taken for the same visit and the job and project it belongs to.
 */
export function renderChecklistPdf(p: ChecklistPrint): Promise<Buffer> {
  const { run, dates } = p;
  const doc = new PDFDocument({
    size: 'A4',
    margin: MARGIN,
    bufferPages: true,
    info: { Title: `${run.template.name} — Job ${p.job.number}`, Author: p.businessName },
  });
  doc.registerFont('body', FONT);
  doc.registerFont('bold', FONT_BOLD);
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const width = doc.page.width - MARGIN * 2;
  const bottom = () => doc.page.height - MARGIN - 20;
  const ensure = (height: number) => {
    if (doc.y + height > bottom()) doc.addPage();
  };
  const rule = (color = RULE) => {
    const y = doc.y + 4;
    doc
      .moveTo(MARGIN, y)
      .lineTo(MARGIN + width, y)
      .strokeColor(color)
      .stroke();
    doc.y = y + 8;
  };
  const muted = (text: string, size = 9) =>
    doc.font('body').fontSize(size).fillColor(MUTED).text(text, MARGIN, doc.y, { width });

  // Header.
  doc.font('bold').fontSize(10).fillColor(MUTED).text(p.businessName, MARGIN, MARGIN, { width });
  doc.font('bold').fontSize(17).fillColor('black').text(run.template.name, { width });
  const status =
    run.status === 'submitted' && run.submittedAt
      ? `Submitted ${dates.dateTime(run.submittedAt, 'long')}${
          run.submittedBy ? ` by ${run.submittedBy.name}` : ''
        }`
      : run.status === 'cancelled'
        ? `Cancelled${run.cancelReason ? `: ${run.cancelReason}` : ''}`
        : 'In progress — not yet submitted';
  muted(
    `${status} · ${run.required ? 'Required' : 'Optional'} · Template version ${run.template.number}`,
  );
  doc.moveDown(0.6);

  // Where the checklist belongs.
  const facts: [string, string][] = [
    ['Job', `${p.job.number} — ${p.job.title}`],
    ['Customer', p.customer],
    ['Location', p.location],
    ['Project', p.project.name],
  ];
  if (p.visit) facts.push(['Visit', p.visit]);
  facts.push(['Progress', `${run.progress.done} of ${run.progress.total} answered`]);
  for (const [label, value] of facts) {
    const y = doc.y;
    doc.font('body').fontSize(9).fillColor(MUTED).text(label, MARGIN, y, { width: 80 });
    doc
      .font('body')
      .fontSize(10)
      .fillColor('black')
      .text(value, MARGIN + 85, y, { width: width - 85 });
    doc.moveDown(0.15);
  }
  if (run.missing.length) {
    doc.moveDown(0.3);
    doc
      .font('bold')
      .fontSize(9)
      .fillColor('#9a3412')
      .text(`Still required: ${run.missing.join(', ')}`, MARGIN, doc.y, { width });
  }
  doc.moveDown(0.4);
  rule('#999999');

  // Fields in template order.
  const responses = new Map(run.responses.map((r) => [r.fieldKey, r]));
  for (const field of run.fields) {
    const response = responses.get(field.key);
    ensure(48);
    if (field.type === 'instruction') {
      doc.font('bold').fontSize(10).fillColor('black').text(field.label, MARGIN, doc.y, { width });
      if (field.help) muted(field.help);
      doc.moveDown(0.4);
      rule();
      continue;
    }
    doc
      .font('bold')
      .fontSize(10)
      .fillColor('black')
      .text(`${field.label}${field.required ? ' (required)' : ''}`, MARGIN, doc.y, { width });
    if (field.help) muted(field.help, 8.5);
    doc.moveDown(0.2);
    const answer = printedAnswer(field, response?.value, dates);
    if (response?.exceptionReason) {
      doc
        .font('body')
        .fontSize(10)
        .fillColor('#9a3412')
        .text(`Skipped: ${response.exceptionReason}`, MARGIN, doc.y, { width });
      if (response.exceptionBy) muted(`Exception recorded by ${response.exceptionBy.name}`, 8.5);
    } else if (answer !== null) {
      doc.font('body').fontSize(10).fillColor('black').text(answer, MARGIN, doc.y, { width });
    } else if (field.type !== 'photo' || !response?.mediaIds.length) {
      doc.font('body').fontSize(10).fillColor(MUTED).text('Not answered', MARGIN, doc.y, { width });
    }
    if (response && (answer !== null || response.mediaIds.length) && response.answeredBy) {
      muted(`${response.answeredBy.name} · ${dates.dateTime(response.answeredAt)}`, 8.5);
    }

    // Evidence photos, three to a row.
    const ids = response?.mediaIds ?? [];
    if (ids.length) {
      doc.moveDown(0.3);
      if (field.type === 'photo' || field.required) {
        muted(`Evidence: ${ids.length} photo${ids.length === 1 ? '' : 's'}`, 8.5);
        doc.moveDown(0.2);
      }
      const perRow = Math.max(1, Math.floor((width + PHOTO_GAP) / (PHOTO + PHOTO_GAP)));
      for (let i = 0; i < ids.length; i += perRow) {
        ensure(PHOTO + 34);
        const top = doc.y;
        let rowBottom = top;
        ids.slice(i, i + perRow).forEach((id, n) => {
          const photo = p.photos.get(id);
          const left = MARGIN + n * (PHOTO + PHOTO_GAP);
          if (photo?.image) {
            const scale = Math.min(PHOTO / photo.image.width, PHOTO / photo.image.height);
            const w = photo.image.width * scale;
            const h = photo.image.height * scale;
            doc.image(photo.image.data, left, top, { width: w, height: h });
            doc.rect(left, top, w, h).strokeColor(RULE).stroke();
          } else {
            doc.rect(left, top, PHOTO, PHOTO).strokeColor(RULE).stroke();
            doc
              .font('body')
              .fontSize(8)
              .fillColor(MUTED)
              .text(photo?.withheld ?? 'Photo unavailable', left + 8, top + PHOTO / 2 - 10, {
                width: PHOTO - 16,
                align: 'center',
              });
          }
          const caption = photo
            ? [photo.fileName, photo.capturedAt ? dates.dateTime(photo.capturedAt) : null]
                .filter(Boolean)
                .join('\n')
            : 'Photo removed';
          doc
            .font('body')
            .fontSize(7.5)
            .fillColor(MUTED)
            .text(caption, left, top + PHOTO + 3, { width: PHOTO, ellipsis: true, height: 20 });
          rowBottom = Math.max(rowBottom, doc.y);
        });
        doc.x = MARGIN;
        doc.y = Math.max(rowBottom, top + PHOTO + 24) + 6;
      }
    }
    doc.moveDown(0.4);
    rule();
  }

  // Signatures.
  if (p.signatures.length) {
    // Keep the heading with the first signature.
    ensure(200);
    doc.moveDown(0.4);
    doc.font('bold').fontSize(12).fillColor('black').text('Signatures', MARGIN, doc.y, { width });
    doc.moveDown(0.3);
    for (const s of p.signatures) {
      ensure(150);
      if (s.statement) {
        doc.font('body').fontSize(9).fillColor('black').text(s.statement, MARGIN, doc.y, { width });
        doc.moveDown(0.2);
      }
      const top = doc.y;
      try {
        doc.image(s.png, MARGIN, top, { fit: [220, 70] });
      } catch {
        doc.rect(MARGIN, top, 220, 70).strokeColor(RULE).stroke();
      }
      doc.y = top + 74;
      doc
        .moveTo(MARGIN, doc.y)
        .lineTo(MARGIN + 220, doc.y)
        .strokeColor('#999999')
        .stroke();
      doc.y += 4;
      doc
        .font('bold')
        .fontSize(10)
        .fillColor('black')
        .text(`${s.signerName} (${SIGNER_ROLE_LABELS[s.signerRole]})`, MARGIN, doc.y, { width });
      muted(`For: ${s.purpose}`);
      muted(
        `Signed ${dates.dateTime(s.signedAt, 'long')}${
          s.capturedBy ? ` · taken by ${s.capturedBy.name}` : ''
        }`,
      );
      muted(`Signature image SHA-256 ${s.imageSha256}`, 7.5);
      doc.moveDown(0.6);
    }
  }

  // Footer on every page: what this is and where it came from.
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    // Writing inside the bottom margin would otherwise start a new page.
    doc.page.margins.bottom = 0;
    const lines = [
      `Job ${p.job.number} · project ${p.project.id} · checklist ${run.id}`,
      `Made ${dates.dateTime(p.generatedAt)} by ${p.generatedBy} · page ${
        i - range.start + 1
      } of ${range.count}`,
    ];
    lines.forEach((line, n) =>
      doc
        .font('body')
        .fontSize(7)
        .fillColor(MUTED)
        .text(line, MARGIN, doc.page.height - MARGIN + 4 + n * 10, {
          width,
          align: 'center',
          lineBreak: false,
        }),
    );
  }
  doc.end();
  return done;
}
