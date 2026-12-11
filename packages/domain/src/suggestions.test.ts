import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { haversineKm, rankSuggestions, type SuggestionCandidate } from './suggestions.js';

const person = (p: Partial<SuggestionCandidate> & { name: string }): SuggestionCandidate => ({
  userId: p.name,
  skills: [],
  blocking: 0,
  warnings: 0,
  bookedMinutes: 0,
  distanceKm: null,
  ...p,
});

describe('rankSuggestions', () => {
  it('ranks free, skilled, lightly loaded, nearby people first, with reasons', () => {
    const ranked = rankSuggestions(
      [
        person({ name: 'Busy Bea', blocking: 1, skills: ['Gas safe'] }),
        person({ name: 'Unskilled Uma' }),
        person({ name: 'Loaded Lou', skills: ['gas SAFE'], bookedMinutes: 300 }),
        person({ name: 'Near Nia', skills: ['Gas safe'], bookedMinutes: 90, distanceKm: 2 }),
        person({ name: 'Far Fay', skills: ['Gas safe'], bookedMinutes: 90, distanceKm: 20 }),
      ],
      ['Gas safe'],
    );
    expect(ranked.map((r) => r.name)).toEqual([
      'Near Nia',
      'Far Fay',
      'Loaded Lou',
      'Unskilled Uma',
      'Busy Bea',
    ]);
    expect(ranked[0]!.reasons).toEqual([
      'Free at this time',
      'Has all required skills (Gas safe)',
      '1 h 30 min booked that day',
      '2.0 km from their previous visit',
    ]);
    expect(ranked[3]!.reasons).toContain('Missing Gas safe');
    expect(ranked[4]!.reasons[0]).toBe('Already booked or away at this time');
  });

  it('is deterministic whatever the input order', () => {
    const arb = fc.uniqueArray(
      fc.record({
        userId: fc.uuid(),
        name: fc.constantFrom('A', 'B', 'C'),
        skills: fc.subarray(['x', 'y', 'z']),
        blocking: fc.integer({ min: 0, max: 2 }),
        warnings: fc.integer({ min: 0, max: 1 }),
        bookedMinutes: fc.integer({ min: 0, max: 600 }),
        distanceKm: fc.option(fc.double({ min: 0, max: 100, noNaN: true })),
      }),
      { maxLength: 8, selector: (c: { userId: string }) => c.userId },
    );
    fc.assert(
      fc.property(arb, (cs) => {
        const a = rankSuggestions(cs, ['x']).map((s) => s.userId);
        const b = rankSuggestions([...cs].reverse(), ['x']).map((s) => s.userId);
        expect(a).toEqual(b);
      }),
    );
  });
});

it('measures great-circle distance', () => {
  // London to Paris is about 344 km.
  const d = haversineKm(
    { latitude: 51.5074, longitude: -0.1278 },
    { latitude: 48.8566, longitude: 2.3522 },
  );
  expect(d).toBeGreaterThan(340);
  expect(d).toBeLessThan(348);
});
