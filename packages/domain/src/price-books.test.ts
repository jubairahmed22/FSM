import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  isPriceBookApplicable,
  rankPriceBooks,
  resolvePrices,
  type PriceBookRule,
  type PriceContext,
} from './price-books.js';

const book = (b: Partial<PriceBookRule> & { id: string }): PriceBookRule => ({
  name: b.id,
  status: 'active',
  branchId: null,
  customerTag: null,
  effectiveFrom: null,
  effectiveTo: null,
  ...b,
});

const ctx: PriceContext = { branchId: 'north', customerTags: ['Commercial'], date: '2027-03-01' };

describe('price books', () => {
  it('applies only active books whose branch, segment and dates match', () => {
    expect(isPriceBookApplicable(book({ id: 'a' }), ctx)).toBe(true);
    expect(isPriceBookApplicable(book({ id: 'a', status: 'archived' }), ctx)).toBe(false);
    expect(isPriceBookApplicable(book({ id: 'a', branchId: 'south' }), ctx)).toBe(false);
    expect(isPriceBookApplicable(book({ id: 'a', customerTag: 'commercial ' }), ctx)).toBe(true);
    expect(isPriceBookApplicable(book({ id: 'a', customerTag: 'Domestic' }), ctx)).toBe(false);
    expect(isPriceBookApplicable(book({ id: 'a', effectiveFrom: '2027-03-01' }), ctx)).toBe(true);
    expect(isPriceBookApplicable(book({ id: 'a', effectiveFrom: '2027-03-02' }), ctx)).toBe(false);
    expect(isPriceBookApplicable(book({ id: 'a', effectiveTo: '2027-02-28' }), ctx)).toBe(false);
  });

  it('ranks the most specific, then the most recent book first', () => {
    const ranked = rankPriceBooks(
      [
        book({ id: 'general' }),
        book({ id: 'branch', branchId: 'north' }),
        book({ id: 'segment', customerTag: 'Commercial' }),
        book({ id: 'both', customerTag: 'Commercial', branchId: 'north' }),
        book({ id: 'general-2027', effectiveFrom: '2027-01-01' }),
      ],
      ctx,
    );
    expect(ranked.map((b) => b.id)).toEqual([
      'both',
      'segment',
      'branch',
      'general-2027',
      'general',
    ]);
  });

  it('prices each item from the first ranked book that lists it, else the catalog', () => {
    const prices = resolvePrices(
      [
        { id: 'boiler', unitPrice: '100' },
        { id: 'filter', unitPrice: '20' },
        { id: 'callout', unitPrice: '50' },
      ],
      [book({ id: 'trade', customerTag: 'commercial' }), book({ id: 'spring', name: 'Spring' })],
      new Map([
        ['trade', new Map([['boiler', '80']])],
        [
          'spring',
          new Map([
            ['boiler', '90'],
            ['filter', '18'],
          ]),
        ],
      ]),
      ctx,
    );
    expect(prices).toEqual([
      { catalogItemId: 'boiler', unitPrice: '80', priceBook: { id: 'trade', name: 'trade' } },
      { catalogItemId: 'filter', unitPrice: '18', priceBook: { id: 'spring', name: 'Spring' } },
      { catalogItemId: 'callout', unitPrice: '50', priceBook: null },
    ]);
  });

  it('is deterministic whatever the order of the books', () => {
    const arb = fc.uniqueArray(
      fc.record({
        id: fc.uuid(),
        name: fc.constantFrom('A', 'B'),
        status: fc.constantFrom('active', 'archived' as const),
        branchId: fc.constantFrom(null, 'north', 'south'),
        customerTag: fc.constantFrom(null, 'Commercial', 'Domestic'),
        effectiveFrom: fc.constantFrom(null, '2027-01-01', '2027-06-01'),
        effectiveTo: fc.constantFrom(null, '2027-12-31'),
      }),
      { maxLength: 8, selector: (b: { id: string }) => b.id },
    );
    fc.assert(
      fc.property(arb, (books) => {
        const a = rankPriceBooks(books, ctx).map((b) => b.id);
        expect(rankPriceBooks([...books].reverse(), ctx).map((b) => b.id)).toEqual(a);
      }),
    );
  });
});
