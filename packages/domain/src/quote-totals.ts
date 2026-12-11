import { fromMinor, isDecimal, lineTotalMinor, percentOfMinor } from './money.js';

/**
 * Quote and invoice totals (QUO-002, rulings C-6 and C-11). The server result is authoritative;
 * the web client runs the same function for its live preview, so both always agree.
 *
 * - Each line total is quantity × unit price rounded half-even to minor units.
 * - Discount lines subtract. Tax is calculated, never a line (C-6): the document tax rate is
 *   applied once to the sum of taxable lines, discounts included, rounded half-even.
 *   [ASSUMPTION] Per-document tax rounding until the launch jurisdiction is decided (D-1).
 * - Optional (add-on) lines (QUO-006) count only when `included`. Their line total is still
 *   computed so the customer sees what each option adds. Discounts cannot be optional.
 */
export interface TotalsLine {
  itemType: 'service' | 'material' | 'fee' | 'discount';
  quantity: string;
  unitPrice: string;
  taxTreatment: 'taxable' | 'exempt';
  optional?: boolean;
  /** For an optional line: the customer chose it. Ignored for other lines. */
  included?: boolean;
}

export interface DocumentTotals {
  /** Signed line totals in minor units, in input order. */
  lines: bigint[];
  /** Sum of non-discount lines. */
  subtotalMinor: bigint;
  /** Sum of discount lines, as a positive amount. */
  discountMinor: bigint;
  taxableMinor: bigint;
  taxMinor: bigint;
  totalMinor: bigint;
}

export type TotalsProblem =
  | { index: number; code: 'invalid_quantity' | 'invalid_unit_price' | 'optional_discount' }
  | { index: null; code: 'invalid_tax_rate' | 'discount_exceeds_subtotal' | 'total_too_large' };

/** 10^12 major units: comfortably inside bigint and JavaScript's safe range for display. */
const MAX_MAJOR = 10n ** 12n;

export function computeTotals(
  lines: readonly TotalsLine[],
  taxRate: string,
  minorDigits: number,
): { ok: true; totals: DocumentTotals } | { ok: false; problems: TotalsProblem[] } {
  const problems: TotalsProblem[] = [];
  if (!isDecimal(taxRate) || taxRate.startsWith('-') || Number(taxRate) > 100) {
    problems.push({ index: null, code: 'invalid_tax_rate' });
  }
  lines.forEach((line, index) => {
    if (!isDecimal(line.quantity) || line.quantity.startsWith('-') || Number(line.quantity) === 0)
      problems.push({ index, code: 'invalid_quantity' });
    if (!isDecimal(line.unitPrice) || line.unitPrice.startsWith('-'))
      problems.push({ index, code: 'invalid_unit_price' });
    if (line.optional && line.itemType === 'discount')
      problems.push({ index, code: 'optional_discount' });
  });
  if (problems.length) return { ok: false, problems };

  let subtotalMinor = 0n;
  let discountMinor = 0n;
  let taxableMinor = 0n;
  const totals = lines.map((line) => {
    const amount = lineTotalMinor(line.quantity, line.unitPrice, minorDigits);
    const signed = line.itemType === 'discount' ? -amount : amount;
    if (line.optional && !line.included) return signed;
    if (line.itemType === 'discount') discountMinor += amount;
    else subtotalMinor += amount;
    if (line.taxTreatment === 'taxable') taxableMinor += signed;
    return signed;
  });
  if (discountMinor > subtotalMinor) {
    return { ok: false, problems: [{ index: null, code: 'discount_exceeds_subtotal' }] };
  }
  if (taxableMinor < 0n) taxableMinor = 0n;
  const taxMinor = percentOfMinor(taxableMinor, taxRate);
  const totalMinor = subtotalMinor - discountMinor + taxMinor;
  if (totalMinor >= MAX_MAJOR * 10n ** BigInt(minorDigits)) {
    return { ok: false, problems: [{ index: null, code: 'total_too_large' }] };
  }
  return {
    ok: true,
    totals: { lines: totals, subtotalMinor, discountMinor, taxableMinor, taxMinor, totalMinor },
  };
}

/** Totals as decimal strings, the shape the API and the web client exchange. */
export function formatTotals(totals: DocumentTotals, minorDigits: number) {
  return {
    subtotal: fromMinor(totals.subtotalMinor, minorDigits),
    discount: fromMinor(totals.discountMinor, minorDigits),
    tax: fromMinor(totals.taxMinor, minorDigits),
    total: fromMinor(totals.totalMinor, minorDigits),
  };
}
