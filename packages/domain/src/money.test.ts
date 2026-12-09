import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  currencyMinorDigits,
  fromMinor,
  isDecimal,
  lineTotalMinor,
  normalizeDecimal,
  toMinor,
} from './money.js';

describe('[CAT-003] decimal-safe money (C-11)', () => {
  it('multiplies without floating point error', () => {
    // 0.1 × 3 in floats is 0.30000000000000004.
    expect(lineTotalMinor('3', '0.1', 2)).toBe(30n);
    expect(lineTotalMinor('1.5', '19.99', 2)).toBe(2998n); // 29.985 → 29.98 (half-even)
    expect(lineTotalMinor('2.5', '0.035', 2)).toBe(9n); // 0.0875 → 0.09
    expect(lineTotalMinor('120', '0.004567', 2)).toBe(55n); // sub-cent unit prices
    expect(lineTotalMinor('1', '-25', 2)).toBe(-2500n); // discounts
  });

  it('rounds half to even', () => {
    expect(toMinor('0.125', 2)).toBe(12n);
    expect(toMinor('0.135', 2)).toBe(14n);
    expect(toMinor('-0.125', 2)).toBe(-12n);
    expect(toMinor('2.5', 0)).toBe(2n);
    expect(toMinor('3.5', 0)).toBe(4n);
  });

  it('formats and normalizes', () => {
    expect(fromMinor(1234n, 2)).toBe('12.34');
    expect(fromMinor(-5n, 2)).toBe('-0.05');
    expect(fromMinor(7n, 0)).toBe('7');
    expect(normalizeDecimal('010.500')).toBe('10.5');
    expect(normalizeDecimal('3.000000')).toBe('3');
    expect(isDecimal('1e3')).toBe(false);
    expect(isDecimal('12.1234567')).toBe(false);
  });

  it('knows currency minor units', () => {
    expect(currencyMinorDigits('USD')).toBe(2);
    expect(currencyMinorDigits('JPY')).toBe(0);
    expect(currencyMinorDigits('KWD')).toBe(3);
  });

  it('is exact for whole-cent prices and never off by more than half a minor unit', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10_000 }),
        fc.integer({ min: -1_000_000, max: 1_000_000 }),
        fc.integer({ min: 0, max: 999 }),
        (qty, cents, thousandths) => {
          const price = fromMinor(BigInt(cents), 2);
          expect(lineTotalMinor(String(qty), price, 2)).toBe(BigInt(qty) * BigInt(cents));
          const q = `${qty}.${String(thousandths).padStart(3, '0')}`;
          const exactTimes1000 = BigInt(qty * 1000 + thousandths) * BigInt(cents); // in 1/1000 cent
          const rounded = lineTotalMinor(q, price, 2);
          const diff = rounded * 1000n - exactTimes1000;
          expect(diff <= 500n && diff >= -500n).toBe(true);
        },
      ),
    );
  });
});
