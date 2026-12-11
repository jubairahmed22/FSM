import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MAX_OCCURRENCES,
  describeRecurrence,
  occurrenceDates,
  occurrenceWindow,
  type RecurrenceRule,
} from './recurrence.js';
import { instantToWallTime } from './zoned-time.js';

const rule = (r: Partial<RecurrenceRule>): RecurrenceRule => ({
  frequency: 'weekly',
  interval: 1,
  weekdays: [],
  startDate: '2026-03-02',
  end: { type: 'count', count: 3 },
  ...r,
});

const dates = (r: Partial<RecurrenceRule>) => {
  const out = occurrenceDates(rule(r));
  if (!out.ok) throw new Error(out.problem);
  return out.dates;
};

describe('occurrenceDates', () => {
  it('repeats daily with an interval', () => {
    expect(dates({ frequency: 'daily', interval: 2 })).toEqual([
      '2026-03-02',
      '2026-03-04',
      '2026-03-06',
    ]);
  });

  it('defaults a weekly rule to the start weekday and honours listed weekdays', () => {
    // 2026-03-02 is a Monday.
    expect(dates({})).toEqual(['2026-03-02', '2026-03-09', '2026-03-16']);
    expect(
      dates({ weekdays: [4, 1], startDate: '2026-03-03', end: { type: 'count', count: 4 } }),
    ).toEqual(['2026-03-05', '2026-03-09', '2026-03-12', '2026-03-16']);
    expect(
      dates({ interval: 2, weekdays: [5], end: { type: 'until', until: '2026-03-31' } }),
    ).toEqual(['2026-03-06', '2026-03-20']);
  });

  it('skips months without the start day', () => {
    expect(
      dates({ frequency: 'monthly', startDate: '2026-01-31', end: { type: 'count', count: 4 } }),
    ).toEqual(['2026-01-31', '2026-03-31', '2026-05-31', '2026-07-31']);
    expect(
      dates({
        frequency: 'monthly',
        interval: 3,
        startDate: '2026-11-15',
        end: { type: 'until', until: '2027-06-01' },
      }),
    ).toEqual(['2026-11-15', '2027-02-15', '2027-05-15']);
  });

  it('rejects bad rules', () => {
    const problem = (r: Partial<RecurrenceRule>) => {
      const out = occurrenceDates(rule(r));
      return out.ok ? null : out.problem;
    };
    expect(problem({ startDate: '2026-02-30' })).toBe('invalid_start');
    expect(problem({ interval: 0 })).toBe('invalid_interval');
    expect(problem({ weekdays: [8] })).toBe('invalid_weekdays');
    expect(problem({ end: { type: 'until', until: '2026-03-01' } })).toBe('until_before_start');
    expect(problem({ end: { type: 'count', count: MAX_OCCURRENCES + 1 } })).toBe(
      'too_many_occurrences',
    );
    expect(problem({ frequency: 'daily', end: { type: 'until', until: '2027-12-31' } })).toBe(
      'too_many_occurrences',
    );
    expect(
      problem({
        weekdays: [7],
        startDate: '2026-03-02',
        end: { type: 'until', until: '2026-03-05' },
      }),
    ).toBe('no_occurrences');
  });

  it('is ordered, unique, bounded and deterministic', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('daily', 'weekly', 'monthly' as const),
        fc.integer({ min: 1, max: 6 }),
        fc.uniqueArray(fc.integer({ min: 1, max: 7 }), { maxLength: 7 }),
        fc.integer({ min: 0, max: 1000 }),
        fc.integer({ min: 1, max: 60 }),
        (frequency, interval, weekdays, offset, count) => {
          const startDate = new Date(Date.UTC(2026, 0, 1) + offset * 86_400_000)
            .toISOString()
            .slice(0, 10);
          const r = rule({
            frequency,
            interval,
            weekdays,
            startDate,
            end: { type: 'count', count },
          });
          const a = occurrenceDates(r);
          expect(a).toEqual(occurrenceDates(r));
          if (!a.ok) return;
          expect(a.dates.length).toBe(count);
          expect(a.dates[0]! >= startDate).toBe(true);
          for (let i = 1; i < a.dates.length; i++) expect(a.dates[i]! > a.dates[i - 1]!).toBe(true);
        },
      ),
    );
  });
});

describe('occurrenceWindow', () => {
  it('keeps the local time across a DST change', () => {
    const tz = 'America/New_York';
    // US DST starts 2026-03-08.
    for (const date of ['2026-03-07', '2026-03-09']) {
      const w = occurrenceWindow(date, '09:00', 90, tz)!;
      expect(instantToWallTime(w.start, tz)).toEqual({ date, time: '09:00' });
      expect(w.end - w.start).toBe(90 * 60_000);
    }
  });

  it('moves a time skipped by DST to after the gap', () => {
    const w = occurrenceWindow('2026-03-08', '02:30', 60, 'America/New_York')!;
    expect(instantToWallTime(w.start, 'America/New_York').time).toBe('03:30');
  });
});

it('describes rules', () => {
  expect(describeRecurrence(rule({ interval: 2, weekdays: [4, 1] }))).toBe(
    'Every 2 weeks on Mon, Thu · 3 visits',
  );
  expect(
    describeRecurrence(
      rule({
        frequency: 'monthly',
        startDate: '2026-03-15',
        end: { type: 'until', until: '2026-12-31' },
      }),
    ),
  ).toBe('Every month on day 15 · until 2026-12-31');
});
