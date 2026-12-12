import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

const FONT = fileURLToPath(new URL('../../../assets/fonts/DejaVuSans.ttf', import.meta.url));
const FONT_BOLD = fileURLToPath(
  new URL('../../../assets/fonts/DejaVuSans-Bold.ttf', import.meta.url),
);

/** 4 × 6 inch, the common shipping-label size, so it prints on label printers and plain paper. */
const PAGE: [number, number] = [288, 432];
const MARGIN = 24;
const MUTED = '#555555';

export interface QrLabel {
  businessName: string;
  projectName: string;
  customer: string;
  address: string | null;
  url: string;
  /** e.g. "Made 12 Dec 2026 by Ana Ruiz" */
  footer: string;
}

/** The QR modules for `url`, row by row; medium error correction survives scuffed labels. */
export function qrMatrix(url: string): boolean[][] {
  const { modules } = QRCode.create(url, { errorCorrectionLevel: 'M' });
  const rows: boolean[][] = [];
  for (let y = 0; y < modules.size; y++) {
    const row: boolean[] = [];
    for (let x = 0; x < modules.size; x++) row.push(Boolean(modules.get(x, y)));
    rows.push(row);
  }
  return rows;
}

/** VIS-026: a printable label for a site, van or binder that opens the project when scanned. */
export async function renderQrLabel(label: QrLabel): Promise<Buffer> {
  const doc = new PDFDocument({
    size: PAGE,
    margin: MARGIN,
    info: { Title: `QR code — ${label.projectName}`, Author: label.businessName },
  });
  doc.registerFont('body', FONT);
  doc.registerFont('bold', FONT_BOLD);
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const width = PAGE[0] - MARGIN * 2;
  doc.font('bold').fontSize(10).fillColor(MUTED).text(label.businessName, { width });
  doc.moveDown(0.3);
  doc
    .font('bold')
    .fontSize(16)
    .fillColor('black')
    .text(label.projectName, { width, height: 40, ellipsis: true });
  doc.font('body').fontSize(10).text(label.customer, { width });
  if (label.address) doc.fillColor(MUTED).text(label.address, { width });

  // The code itself, with the four-module quiet zone the standard asks for.
  const matrix = qrMatrix(label.url);
  const quiet = 4;
  const top = doc.y + 10;
  // Shrink the code when a long name wraps, so the label always stays one page.
  const side = Math.min(width, PAGE[1] - MARGIN - 64 - top);
  const left = MARGIN + (width - side) / 2;
  const cell = side / (matrix.length + quiet * 2);
  doc.rect(left, top, side, side).fill('white');
  doc.fillColor('black');
  matrix.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) {
        doc.rect(left + (x + quiet) * cell, top + (y + quiet) * cell, cell, cell);
      }
    }),
  );
  doc.fill('black');

  // The notes sit below the code inside the bottom margin; never let them start a new page.
  doc.page.margins.bottom = 0;
  doc.y = top + side + 6;
  doc
    .font('bold')
    .fontSize(10)
    .fillColor('black')
    .text('Scan to open this project.', MARGIN, doc.y, {
      width,
      align: 'center',
    });
  doc
    .font('body')
    .fontSize(8)
    .fillColor(MUTED)
    .text('Team members must sign in; project access rules apply.', {
      width,
      align: 'center',
    });
  doc.text(label.footer, { width, align: 'center' });
  doc.end();
  return done;
}
