/**
 * Decimal-safe money (CAT-003, ruling C-11). Unit prices and quantities are decimal strings
 * (numeric(18,6) in Postgres); line and document totals are integer minor units after rounding
 * half-to-even. Never use binary floating point for money.
 */

const DECIMAL = /^-?\d{1,12}(\.\d{1,6})?$/;

/** A non-negative-or-signed decimal string with up to 12 integer and 6 fractional digits. */
export function isDecimal(value: string): boolean {
  return DECIMAL.test(value);
}

interface Scaled {
  value: bigint;
  scale: number;
}

function parse(value: string): Scaled {
  if (!isDecimal(value)) throw new Error(`Not a decimal: ${value}`);
  const negative = value.startsWith('-');
  const [whole, fraction = ''] = (negative ? value.slice(1) : value).split('.');
  const digits = BigInt(`${whole}${fraction}`);
  return { value: negative ? -digits : digits, scale: fraction.length };
}

/** Divides with round-half-to-even (banker's rounding). */
function divideHalfEven(numerator: bigint, denominator: bigint): bigint {
  const negative = numerator < 0n !== denominator < 0n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  let q = n / d;
  const r = n % d;
  const twice = r * 2n;
  if (twice > d || (twice === d && q % 2n === 1n)) q += 1n;
  return negative ? -q : q;
}

/** quantity × unit price, rounded half-even to the currency's minor units, e.g. cents. */
export function lineTotalMinor(quantity: string, unitPrice: string, minorDigits: number): bigint {
  const q = parse(quantity);
  const p = parse(unitPrice);
  const product = q.value * p.value;
  const scale = q.scale + p.scale;
  if (scale <= minorDigits) return product * 10n ** BigInt(minorDigits - scale);
  return divideHalfEven(product, 10n ** BigInt(scale - minorDigits));
}

/** A decimal string to minor units, rounding half-even, e.g. ("12.345", 2) → 1234n. */
export function toMinor(amount: string, minorDigits: number): bigint {
  return lineTotalMinor('1', amount, minorDigits);
}

/** Minor units back to a fixed decimal string, e.g. (1234n, 2) → "12.34". */
export function fromMinor(minor: bigint, minorDigits: number): string {
  const negative = minor < 0n;
  const digits = (negative ? -minor : minor).toString().padStart(minorDigits + 1, '0');
  const whole = digits.slice(0, digits.length - minorDigits);
  const fraction = digits.slice(digits.length - minorDigits);
  return `${negative ? '-' : ''}${whole}${minorDigits ? `.${fraction}` : ''}`;
}

/** Normalizes a decimal string for storage/comparison: "010.500" → "10.5". */
export function normalizeDecimal(value: string): string {
  const { value: v, scale } = parse(value);
  if (scale === 0) return v.toString();
  const s = fromMinor(v, scale).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
}

/** Minor-unit digits for an ISO 4217 currency (e.g. USD 2, JPY 0, KWD 3). */
export function currencyMinorDigits(currency: string): number {
  return (
    new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  );
}

/**
 * A percentage of a minor-unit amount, rounded half-even, e.g. (10000n, "8.875") → 888n.
 * Used for tax on a document's taxable base.
 */
export function percentOfMinor(minor: bigint, percent: string): bigint {
  const p = parse(percent);
  return divideHalfEven(minor * p.value, 100n * 10n ** BigInt(p.scale));
}
