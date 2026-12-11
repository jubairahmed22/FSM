import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import type { QuoteDocument } from '@fsm/contracts';
import { displayFormatter } from '@fsm/domain';

// DejaVu Sans covers Latin, Greek and Cyrillic names and symbols such as − and €.
const FONT = fileURLToPath(new URL('../../../assets/fonts/DejaVuSans.ttf', import.meta.url));
const FONT_BOLD = fileURLToPath(
  new URL('../../../assets/fonts/DejaVuSans-Bold.ttf', import.meta.url),
);

const MARGIN = 50;
const MUTED = '#555555';

/** The parts of a customer document both quotes and invoices print. */
export type PrintableDocument = Pick<
  QuoteDocument,
  'number' | 'title' | 'currency' | 'locale' | 'taxRate' | 'message' | 'terms'
> & {
  /** Missing on documents issued before date formats were snapshotted. */
  dateFormat?: QuoteDocument['dateFormat'];
  business: Omit<QuoteDocument['business'], 'logoUrl'>;
  customer: { name: string; location: string };
  /** Quote lines may be optional add-ons (QUO-006); job and invoice lines never are. */
  lines: (Omit<QuoteDocument['lines'][number], 'optional'> & { optional?: boolean })[];
  totals: QuoteDocument['totals'];
};

/** What differs between document kinds: the heading, the facts under it and extra totals. */
export interface PdfLayout {
  heading: string;
  /** Lines under the heading, given the long date formatter. */
  facts: (date: (iso: string) => string) => string[];
  preparedFor: string;
  /** Rows after the total, e.g. paid and balance due; amounts as decimal strings. */
  extraTotals?: { label: string; amount: string; bold?: boolean }[];
}

/**
 * QUO-003: the branded PDF of a quote document (an issued revision or the draft preview). It is
 * drawn from the same document the customer page shows, so the two always agree.
 */
export function renderQuotePdf(d: QuoteDocument, logo: Buffer | null): Promise<Buffer> {
  return renderDocumentPdf(d, logo, {
    heading: `Quote ${d.number}`,
    facts: (date) => [
      d.revision ? `Revision ${d.revision}` : 'Preview — not yet sent',
      `Issued ${date(d.issueDate)}`,
      `Valid until ${date(d.expiryDate)}`,
    ],
    preparedFor: 'Prepared for',
  });
}

/** Draws a quote or invoice (FIN-002 reuses the quote layout). */
export function renderDocumentPdf(
  d: PrintableDocument,
  logo: Buffer | null,
  layout: PdfLayout,
): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margin: MARGIN,
    info: { Title: layout.heading, Author: d.business.name },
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
  const money = (amount: string, unitPrice = false) =>
    new Intl.NumberFormat(d.locale, {
      style: 'currency',
      currency: d.currency,
      ...(unitPrice ? { maximumFractionDigits: 6 } : {}),
    }).format(amount as unknown as number);
  const dates = displayFormatter({
    locale: d.locale,
    timeZone: 'UTC',
    dateFormat: d.dateFormat ?? 'locale',
    timeFormat: 'locale',
  });
  const date = (iso: string) => dates.day(iso, 'long');

  // Header: business on the left, quote facts on the right.
  let y = MARGIN;
  if (logo) {
    try {
      doc.image(logo, MARGIN, y, { fit: [160, 50] });
      y += 60;
    } catch {
      // Unsupported image format (e.g. WebP): the PDF goes out without the logo.
    }
  }
  doc.font('bold').fontSize(13).fillColor('black').text(d.business.name, MARGIN, y);
  doc.font('body').fontSize(9).fillColor(MUTED);
  const a = d.business.address;
  if (a) doc.text([a.line1, a.line2, a.city, a.region, a.postalCode].filter(Boolean).join(', '));
  const contact = [d.business.email, d.business.phone].filter(Boolean).join(' · ');
  if (contact) doc.text(contact);
  if (d.business.taxRegistrationNumber) doc.text(`Tax number ${d.business.taxRegistrationNumber}`);
  const leftBottom = doc.y;

  doc.font('bold').fontSize(16).fillColor('black');
  doc.text(layout.heading, MARGIN, MARGIN, { width, align: 'right' });
  doc.font('body').fontSize(9).fillColor(MUTED);
  for (const fact of layout.facts(date)) doc.text(fact, { width, align: 'right' });

  y = Math.max(leftBottom, doc.y) + 16;
  doc
    .moveTo(MARGIN, y)
    .lineTo(MARGIN + width, y)
    .strokeColor('#dddddd')
    .stroke();

  // Customer and title.
  doc
    .font('body')
    .fontSize(9)
    .fillColor(MUTED)
    .text(layout.preparedFor, MARGIN, y + 14);
  doc.font('bold').fontSize(11).fillColor('black').text(d.customer.name);
  doc.font('body').fontSize(9).text(d.customer.location);
  doc.moveDown(0.8).font('bold').fontSize(13).text(d.title);
  if (d.message) doc.moveDown(0.3).font('body').fontSize(10).text(d.message, { width });

  // Lines.
  const cols = { name: MARGIN, qty: MARGIN + width * 0.55, price: MARGIN + width * 0.68 };
  const right = (text: string, x: number, w: number, yy: number) =>
    doc.text(text, x, yy, { width: w, align: 'right' });
  const header = (yy: number) => {
    doc.font('bold').fontSize(9).fillColor(MUTED);
    doc.text('Description', cols.name, yy);
    right('Qty', cols.qty, width * 0.12, yy);
    right('Price', cols.price, width * 0.16, yy);
    right('Amount', MARGIN, width, yy);
    return yy + 16;
  };
  y = header(doc.y + 18);
  for (const l of d.lines) {
    const nameWidth = width * 0.53;
    doc.font('body').fontSize(10);
    const descHeight = l.description
      ? doc.fontSize(8.5).heightOfString(l.description, { width: nameWidth })
      : 0;
    const rowHeight =
      doc.fontSize(10).heightOfString(l.name, { width: nameWidth }) + descHeight + 8;
    if (y + rowHeight > doc.page.height - MARGIN - 120) {
      doc.addPage();
      y = header(MARGIN);
    }
    doc
      .font('bold')
      .fontSize(10)
      .fillColor('black')
      .text(l.optional ? `${l.name} (optional)` : l.name, cols.name, y, { width: nameWidth });
    if (l.description) {
      doc.font('body').fontSize(8.5).fillColor(MUTED).text(l.description, { width: nameWidth });
    }
    doc.font('body').fontSize(10).fillColor('black');
    right(`${l.quantity}${l.unit !== 'each' ? ` ${l.unit}` : ''}`, cols.qty, width * 0.12, y);
    right(money(l.unitPrice, true), cols.price, width * 0.16, y);
    // QUO-006: an optional line shows what it would add; it is not in the totals below.
    right(l.optional ? `+${money(l.lineTotal)}` : money(l.lineTotal), MARGIN, width, y);
    y += rowHeight;
    doc
      .moveTo(MARGIN, y - 4)
      .lineTo(MARGIN + width, y - 4)
      .strokeColor('#eeeeee')
      .stroke();
  }

  // Totals.
  y += 6;
  const totalRow = (label: string, value: string, bold = false) => {
    doc
      .font(bold ? 'bold' : 'body')
      .fontSize(bold ? 11 : 10)
      .fillColor(bold ? 'black' : MUTED);
    doc.text(label, MARGIN + width * 0.55, y, { width: width * 0.25 });
    doc.fillColor('black');
    right(value, MARGIN, width, y);
    y += bold ? 18 : 15;
  };
  totalRow('Subtotal', money(d.totals.subtotal));
  if (!/^0(\.0+)?$/.test(d.totals.discount)) totalRow('Discounts', `−${money(d.totals.discount)}`);
  totalRow(`Tax (${d.taxRate}%)`, money(d.totals.tax));
  totalRow(
    d.lines.some((l) => l.optional) ? 'Total without options' : 'Total',
    money(d.totals.total),
    true,
  );
  for (const row of layout.extraTotals ?? []) totalRow(row.label, money(row.amount), row.bold);

  if (d.terms) {
    doc
      .moveDown(1)
      .font('bold')
      .fontSize(9)
      .fillColor('black')
      .text('Terms', MARGIN, y + 10);
    doc.font('body').fontSize(8.5).fillColor(MUTED).text(d.terms, { width });
  }
  if (d.business.footer) {
    doc
      .moveDown(1.5)
      .font('body')
      .fontSize(8)
      .fillColor(MUTED)
      .text(d.business.footer, MARGIN, undefined, {
        width,
        align: 'center',
      });
  }
  doc.end();
  return done;
}
