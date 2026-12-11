import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { displayFormatter, type DateFormat, type TimeFormat } from '@fsm/domain';

const FONT = fileURLToPath(new URL('../../assets/fonts/DejaVuSans.ttf', import.meta.url));
const FONT_BOLD = fileURLToPath(new URL('../../assets/fonts/DejaVuSans-Bold.ttf', import.meta.url));
const MARGIN = 48;
const MUTED = '#555555';

type Point = { x: number; y: number };
type Color = 'red' | 'yellow' | 'blue' | 'green' | 'white' | 'black';
type Stroke = 'thin' | 'medium' | 'thick';

/** The vector markup shapes of the API contract (coordinates are fractions of the image). */
export type Shape =
  | { type: 'arrow' | 'line'; from: Point; to: Point; color: Color; stroke: Stroke }
  | {
      type: 'rectangle' | 'ellipse';
      x: number;
      y: number;
      width: number;
      height: number;
      color: Color;
      stroke: Stroke;
    }
  | { type: 'pen' | 'highlighter'; points: Point[]; color: Color; stroke: Stroke }
  | { type: 'text'; at: Point; text: string; color: Color }
  | { type: 'marker'; at: Point; number: number; color: Color }
  | { type: 'blur'; x: number; y: number; width: number; height: number };

export interface PrintPhoto {
  mediaId: string;
  capturedAt: string | null;
  annotations: Shape[];
}

export interface PrintableReport {
  templateLabel: string;
  title: string;
  summary: string;
  generatedOn: string;
  locale: string;
  timezone: string;
  /** Frozen with the revision; missing on revisions generated before formats were kept. */
  dateFormat?: DateFormat;
  timeFormat?: TimeFormat;
  revision: number;
  preparedBy: string;
  business: {
    name: string;
    address: {
      line1?: string;
      line2?: string;
      city?: string;
      region?: string;
      postalCode?: string;
    } | null;
    email: string | null;
    phone: string | null;
  };
  customer: { name: string; location: string | null };
  job: { number: string; title: string } | null;
  items: (
    | { kind: 'photo'; caption: string; photo: PrintPhoto }
    | { kind: 'comparison'; caption: string; before: PrintPhoto; after: PrintPhoto }
  )[];
}

/** A JPEG ready to place, with its pixel size. */
export interface PrintImage {
  data: Buffer;
  width: number;
  height: number;
}

const COLORS: Record<Color, string> = {
  red: '#e5484d',
  yellow: '#f5d90a',
  blue: '#0090ff',
  green: '#30a46c',
  white: '#ffffff',
  black: '#111111',
};
const STROKES: Record<Stroke, number> = { thin: 0.004, medium: 0.007, thick: 0.012 };

/**
 * Draws markup over a placed image (C.5.3: the original is never changed; markup is flattened
 * only into customer outputs). `box` is where the image sits on the page.
 */
export function drawShapes(
  doc: PDFKit.PDFDocument,
  shapes: Shape[],
  box: { x: number; y: number; width: number; height: number },
) {
  const px = (p: Point) => [box.x + p.x * box.width, box.y + p.y * box.height] as const;
  const unit = box.width;
  doc.save();
  doc.rect(box.x, box.y, box.width, box.height).clip();
  for (const s of shapes) {
    // Blur areas are already burnt into the redacted image the report uses (VIS-009).
    if (s.type === 'blur') continue;
    const color = COLORS[s.color];
    doc.strokeColor(color).fillColor(color).opacity(1).lineCap('round').lineJoin('round');
    switch (s.type) {
      case 'line':
      case 'arrow': {
        const lw = Math.max(1, STROKES[s.stroke] * unit);
        const [x1, y1] = px(s.from);
        const [x2, y2] = px(s.to);
        doc.lineWidth(lw).moveTo(x1, y1).lineTo(x2, y2).stroke();
        if (s.type === 'arrow') {
          const angle = Math.atan2(y2 - y1, x2 - x1);
          const head = Math.max(6, unit * 0.035);
          for (const side of [-1, 1]) {
            const a = angle + Math.PI - side * (Math.PI / 7);
            doc
              .moveTo(x2, y2)
              .lineTo(x2 + head * Math.cos(a), y2 + head * Math.sin(a))
              .stroke();
          }
        }
        break;
      }
      case 'rectangle':
      case 'ellipse': {
        doc.lineWidth(Math.max(1, STROKES[s.stroke] * unit));
        const [x, y] = px({ x: s.x, y: s.y });
        const w = s.width * box.width;
        const h = s.height * box.height;
        if (s.type === 'rectangle') doc.rect(x, y, w, h).stroke();
        else doc.ellipse(x + w / 2, y + h / 2, w / 2, h / 2).stroke();
        break;
      }
      case 'pen':
      case 'highlighter': {
        const highlighter = s.type === 'highlighter';
        doc
          .lineWidth(Math.max(1, STROKES[s.stroke] * unit * (highlighter ? 3 : 1)))
          .opacity(highlighter ? 0.4 : 1);
        const [first, ...rest] = s.points.map(px);
        doc.moveTo(first![0], first![1]);
        for (const [x, y] of rest) doc.lineTo(x, y);
        doc.stroke();
        break;
      }
      case 'text': {
        const [x, y] = px(s.at);
        doc
          .font('bold')
          .fontSize(Math.max(8, unit * 0.035))
          .text(s.text, x, y, {
            lineBreak: false,
          });
        break;
      }
      case 'marker': {
        const [x, y] = px(s.at);
        const r = Math.max(6, unit * 0.028);
        doc.circle(x, y, r).fill();
        const label = String(s.number);
        doc
          .font('bold')
          .fontSize(r * 1.1)
          .fillColor(s.color === 'white' || s.color === 'yellow' ? '#111111' : '#ffffff');
        const tw = doc.widthOfString(label);
        doc.text(label, x - tw / 2, y - r * 0.62, { lineBreak: false });
        break;
      }
    }
  }
  doc.restore();
}

/**
 * The photo report PDF (VIS-021, C.5.7): cover facts, summary, then photos and before/after
 * pairs with captions and capture times, markup flattened in. Every page carries the title,
 * revision and page number so a printed page can be traced back to its revision.
 */
export function renderReportPdf(
  r: PrintableReport,
  images: Map<string, PrintImage>,
  logo: PrintImage | null,
): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: MARGIN,
    bufferPages: true,
    info: { Title: `${r.title} (revision ${r.revision})`, Author: r.business.name },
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
  const dates = displayFormatter({
    locale: r.locale,
    timeZone: r.timezone,
    dateFormat: r.dateFormat ?? 'locale',
    timeFormat: r.timeFormat ?? 'locale',
  });
  const date = (iso: string) => dates.day(iso, 'long');
  const moment = (iso: string) => dates.dateTime(iso);

  // Cover: business on the left, report facts on the right.
  let y = MARGIN;
  if (logo) {
    doc.image(logo.data, MARGIN, y, { fit: [160, 50] });
    y += 60;
  }
  doc
    .font('bold')
    .fontSize(13)
    .fillColor('black')
    .text(r.business.name, MARGIN, y, {
      width: width * 0.55,
    });
  doc.font('body').fontSize(9).fillColor(MUTED);
  const a = r.business.address;
  if (a) {
    doc.text([a.line1, a.line2, a.city, a.region, a.postalCode].filter(Boolean).join(', '), {
      width: width * 0.55,
    });
  }
  const contact = [r.business.email, r.business.phone].filter(Boolean).join(' · ');
  if (contact) doc.text(contact, { width: width * 0.55 });
  const leftBottom = doc.y;
  doc.font('bold').fontSize(16).fillColor('black');
  doc.text(r.templateLabel, MARGIN, MARGIN, { width, align: 'right' });
  doc.font('body').fontSize(9).fillColor(MUTED);
  doc.text(`Revision ${r.revision} · ${date(r.generatedOn)}`, { width, align: 'right' });
  if (r.job) doc.text(`Job ${r.job.number}`, { width, align: 'right' });
  y = Math.max(leftBottom, doc.y) + 14;
  doc
    .moveTo(MARGIN, y)
    .lineTo(MARGIN + width, y)
    .strokeColor('#dddddd')
    .lineWidth(1)
    .stroke();

  doc
    .font('body')
    .fontSize(9)
    .fillColor(MUTED)
    .text('Prepared for', MARGIN, y + 12);
  doc.font('bold').fontSize(11).fillColor('black').text(r.customer.name);
  doc.font('body').fontSize(9);
  if (r.customer.location) doc.text(r.customer.location);
  if (r.job) doc.text(`${r.job.number} · ${r.job.title}`);
  doc.fillColor(MUTED).text(`Prepared by ${r.preparedBy}`);
  doc.moveDown(0.8).font('bold').fontSize(15).fillColor('black').text(r.title, { width });
  if (r.summary) {
    doc.moveDown(0.4).font('body').fontSize(10).text(r.summary, { width });
  }
  y = doc.y + 16;

  const place = (photo: PrintPhoto, x: number, top: number, maxW: number, maxH: number) => {
    const img = images.get(photo.mediaId)!;
    const scale = Math.min(maxW / img.width, maxH / img.height);
    const w = img.width * scale;
    const h = img.height * scale;
    const left = x + (maxW - w) / 2;
    doc.image(img.data, left, top, { width: w, height: h });
    if (photo.annotations.length > 0) {
      drawShapes(doc, photo.annotations, { x: left, y: top, width: w, height: h });
    }
    return h;
  };
  const meta = (photo: PrintPhoto, x: number, top: number, w: number) => {
    if (!photo.capturedAt) return top;
    doc.font('body').fontSize(8).fillColor(MUTED);
    doc.text(`Taken ${moment(photo.capturedAt)}`, x, top, { width: w });
    return doc.y;
  };
  const caption = (text: string, top: number) => {
    if (!text) return top;
    doc
      .font('body')
      .fontSize(10)
      .fillColor('black')
      .text(text, MARGIN, top + 2, { width });
    return doc.y;
  };

  const PHOTO_H = 300;
  const PAIR_H = 220;
  r.items.forEach((item, index) => {
    const captionH = item.caption
      ? doc.font('body').fontSize(10).heightOfString(item.caption, { width }) + 4
      : 0;
    const needed = (item.kind === 'photo' ? PHOTO_H : PAIR_H + 14) + captionH + 26;
    if (y + needed > bottom()) {
      doc.addPage();
      y = MARGIN;
    }
    doc
      .font('bold')
      .fontSize(9)
      .fillColor(MUTED)
      .text(`${index + 1}.`, MARGIN, y);
    y = doc.y + 2;
    if (item.kind === 'photo') {
      const h = place(item.photo, MARGIN, y, width, PHOTO_H);
      y = meta(item.photo, MARGIN, y + h + 4, width);
    } else {
      const half = (width - 12) / 2;
      doc.font('bold').fontSize(9).fillColor('black');
      doc.text('Before', MARGIN, y, { width: half });
      doc.text('After', MARGIN + half + 12, y, { width: half });
      const top = y + 14;
      const h1 = place(item.before, MARGIN, top, half, PAIR_H);
      const h2 = place(item.after, MARGIN + half + 12, top, half, PAIR_H);
      const below = top + Math.max(h1, h2) + 4;
      y = Math.max(
        meta(item.before, MARGIN, below, half),
        meta(item.after, MARGIN + half + 12, below, half),
      );
    }
    y = caption(item.caption, y) + 18;
  });

  // Footer on every page: title, revision, page n of m.
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    // Writing inside the bottom margin would otherwise start a new page.
    doc.page.margins.bottom = 0;
    doc.font('body').fontSize(8).fillColor(MUTED);
    doc.text(
      `${r.title} · Revision ${r.revision} · Page ${i + 1} of ${range.count}`,
      MARGIN,
      doc.page.height - MARGIN + 10,
      { width, align: 'center', lineBreak: false },
    );
  }
  doc.end();
  return done;
}
