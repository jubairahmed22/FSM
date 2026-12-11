import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { percentOfMinor } from './money.js';
import { computeTotals, formatTotals, type TotalsLine } from './quote-totals.js';

const line = (over: Partial<TotalsLine>): TotalsLine => ({
  itemType: 'service',
  quantity: '1',
  unitPrice: '0',
  taxTreatment: 'taxable',
  ...over,
});

describe('[QUO-002] document totals (C-6, C-11)', () => {
  it('sums lines, subtracts discounts and taxes the taxable base once', () => {
    const result = computeTotals(
      [
        line({ quantity: '2', unitPrice: '49.99' }), // 99.98 taxable
        line({ itemType: 'material', quantity: '3', unitPrice: '0.333' }), // 0.999 → 1.00
        line({ itemType: 'fee', unitPrice: '15', taxTreatment: 'exempt' }),
        line({ itemType: 'discount', unitPrice: '10' }), // −10 taxable
      ],
      '8.875',
      2,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.totals.lines).toEqual([9998n, 100n, 1500n, -1000n]);
    expect(result.totals.taxableMinor).toBe(9098n);
    expect(result.totals.taxMinor).toBe(807n); // 807.4475 cents
    expect(formatTotals(result.totals, 2)).toEqual({
      subtotal: '115.98',
      discount: '10.00',
      tax: '8.07',
      total: '114.05',
    });
  });

  it('works for currencies without minor units', () => {
    const result = computeTotals([line({ quantity: '3', unitPrice: '333.5' })], '10', 0);
    expect(result.ok && formatTotals(result.totals, 0)).toEqual({
      subtotal: '1000', // 1000.5 → 1000 (half-even)
      discount: '0',
      tax: '100',
      total: '1100',
    });
  });

  it('rejects bad input with the line index', () => {
    const result = computeTotals(
      [line({ quantity: '0' }), line({ unitPrice: '-1' }), line({ quantity: '1e3' })],
      '101',
      2,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problems).toEqual([
      { index: null, code: 'invalid_tax_rate' },
      { index: 0, code: 'invalid_quantity' },
      { index: 1, code: 'invalid_unit_price' },
      { index: 2, code: 'invalid_quantity' },
    ]);
  });

  it('a discount cannot exceed the subtotal', () => {
    const result = computeTotals(
      [line({ unitPrice: '5' }), line({ itemType: 'discount', unitPrice: '6' })],
      '0',
      2,
    );
    expect(result).toEqual({
      ok: false,
      problems: [{ index: null, code: 'discount_exceeds_subtotal' }],
    });
  });

  it('percentOfMinor rounds half-even', () => {
    expect(percentOfMinor(50n, '1')).toBe(0n); // 0.5 → 0
    expect(percentOfMinor(150n, '1')).toBe(2n); // 1.5 → 2
    expect(percentOfMinor(10000n, '8.875')).toBe(888n);
  });

  it('total = subtotal − discount + tax for any valid lines', () => {
    const decimal = fc
      .tuple(fc.integer({ min: 0, max: 99999 }), fc.integer({ min: 0, max: 9999 }))
      .map(([w, f]) => `${w}.${String(f).padStart(4, '0')}`);
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            itemType: fc.constantFrom('service', 'material', 'fee') as fc.Arbitrary<
              TotalsLine['itemType']
            >,
            quantity: fc.integer({ min: 1, max: 1000 }).map(String),
            unitPrice: decimal,
            taxTreatment: fc.constantFrom('taxable', 'exempt') as fc.Arbitrary<
              TotalsLine['taxTreatment']
            >,
          }),
          { maxLength: 20 },
        ),
        fc.integer({ min: 0, max: 2500 }).map((n) => (n / 100).toFixed(2)),
        (lines, rate) => {
          const result = computeTotals(lines, rate, 2);
          if (!result.ok) return false;
          const t = result.totals;
          return (
            t.totalMinor === t.subtotalMinor - t.discountMinor + t.taxMinor &&
            t.lines.reduce((a, b) => a + b, 0n) === t.subtotalMinor - t.discountMinor &&
            t.taxMinor >= 0n
          );
        },
      ),
    );
  });
});

describe('[QUO-006] optional items', () => {
  const lines = [
    line({ unitPrice: '100' }),
    line({ unitPrice: '40', optional: true }),
    line({ unitPrice: '25', optional: true, taxTreatment: 'exempt' }),
  ];

  it('leaves optional lines out of the totals but still prices each one', () => {
    const result = computeTotals(lines, '10', 2);
    expect(result.ok && result.totals.lines).toEqual([10000n, 4000n, 2500n]);
    expect(result.ok && formatTotals(result.totals, 2)).toEqual({
      subtotal: '100.00',
      discount: '0.00',
      tax: '10.00',
      total: '110.00',
    });
  });

  it('adds the chosen options, taxed by their own treatment', () => {
    const chosen = lines.map((l, i) => ({ ...l, included: i === 1 || i === 2 }));
    const result = computeTotals(chosen, '10', 2);
    expect(result.ok && formatTotals(result.totals, 2)).toEqual({
      subtotal: '165.00',
      discount: '0.00',
      tax: '14.00',
      total: '179.00',
    });
  });

  it('refuses an optional discount', () => {
    expect(
      computeTotals(
        [line({ unitPrice: '5' }), line({ itemType: 'discount', optional: true })],
        '0',
        2,
      ),
    ).toEqual({ ok: false, problems: [{ index: 1, code: 'optional_discount' }] });
  });
});
