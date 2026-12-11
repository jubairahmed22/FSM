import { describe, expect, it } from 'vitest';
import { DEFAULT_BUSINESS_HOURS } from './business-hours.js';
import { displayFormatter } from './display-format.js';
import {
  describeConflict,
  isBlockingConflict,
  scheduleConflicts,
  uncovered,
  workingIntervals,
  type BusyEntry,
} from './scheduling.js';

const at = (s: string) => Date.parse(s);
const iso = (ms: number) => new Date(ms).toISOString();

describe('[SCH-005][TEAM-002] working intervals', () => {
  it('resolves each local day in its own offset across a DST change', () => {
    // Europe/London leaves summer time on Sunday 2026-10-25.
    const days = workingIntervals(
      DEFAULT_BUSINESS_HOURS,
      'Europe/London',
      at('2026-10-23T00:00:00Z'),
      at('2026-10-27T00:00:00Z'),
    ).map((i) => [iso(i.start), iso(i.end)]);
    expect(days).toEqual([
      ['2026-10-23T07:00:00.000Z', '2026-10-23T16:00:00.000Z'], // Friday, BST
      ['2026-10-26T08:00:00.000Z', '2026-10-26T17:00:00.000Z'], // Monday, GMT
    ]);
  });

  it('finds the uncovered parts of a window', () => {
    expect(
      uncovered({ start: 0, end: 100 }, [
        { start: 50, end: 60 },
        { start: 10, end: 20 },
        { start: 15, end: 30 },
      ]),
    ).toEqual([
      { start: 0, end: 10 },
      { start: 30, end: 50 },
      { start: 60, end: 100 },
    ]);
    expect(uncovered({ start: 10, end: 20 }, [{ start: 0, end: 30 }])).toEqual([]);
  });
});

describe('[SCH-003] conflicts', () => {
  const busy: BusyEntry[] = [
    {
      kind: 'visit',
      id: 'v1',
      label: 'J-0001 Boiler',
      start: at('2026-06-15T09:00:00Z'),
      end: at('2026-06-15T11:00:00Z'),
    },
    {
      kind: 'visit',
      id: 'self',
      label: 'J-0002',
      start: at('2026-06-15T09:00:00Z'),
      end: at('2026-06-15T10:00:00Z'),
    },
    {
      kind: 'time_off',
      id: 't1',
      label: 'Holiday',
      start: at('2026-06-16T00:00:00Z'),
      end: at('2026-06-17T00:00:00Z'),
    },
  ];

  it('reports overlaps but not the visit being moved, and touching windows are free', () => {
    const c = scheduleConflicts({
      window: { start: at('2026-06-15T10:00:00Z'), end: at('2026-06-15T12:00:00Z') },
      week: DEFAULT_BUSINESS_HOURS,
      timeZone: 'UTC',
      busy,
      ignoreVisitId: 'self',
    });
    expect(c).toEqual([
      {
        kind: 'overlap',
        visitId: 'v1',
        label: 'J-0001 Boiler',
        start: at('2026-06-15T09:00:00Z'),
        end: at('2026-06-15T11:00:00Z'),
      },
    ]);
    expect(
      scheduleConflicts({
        window: { start: at('2026-06-15T11:00:00Z'), end: at('2026-06-15T12:00:00Z') },
        week: DEFAULT_BUSINESS_HOURS,
        timeZone: 'UTC',
        busy,
        ignoreVisitId: 'self',
      }),
    ).toEqual([]);
  });

  it('reports time off as blocking and hours outside the working day as a warning', () => {
    const c = scheduleConflicts({
      window: { start: at('2026-06-16T16:00:00Z'), end: at('2026-06-16T18:00:00Z') },
      week: DEFAULT_BUSINESS_HOURS,
      timeZone: 'UTC',
      busy,
    });
    expect(c.map((x) => x.kind)).toEqual(['time_off', 'outside_hours']);
    expect(c.map(isBlockingConflict)).toEqual([true, false]);
    expect(iso(c[1]!.start)).toBe('2026-06-16T17:00:00.000Z');
    // In the organization's formats; a whole day off shows both of its ends.
    const dates = displayFormatter({
      locale: 'en-GB',
      timeZone: 'UTC',
      dateFormat: 'ymd',
      timeFormat: '24h',
    });
    expect(describeConflict(c[0]!, dates)).toBe(
      'On time off: Holiday (2026-06-16 00:00 – 2026-06-17 00:00)',
    );
    expect(describeConflict(c[1]!, dates)).toBe('Outside working hours (2026-06-16 17:00–18:00)');
    const us = displayFormatter({ ...dates.format, locale: 'en-US', dateFormat: 'locale' });
    expect(describeConflict(c[1]!, us).replace(/\s/g, ' ')).toBe(
      'Outside working hours (Jun 16, 2026, 17:00 – 18:00)',
    );
  });

  it('treats a weekend as outside working hours in the person’s own zone', () => {
    // Saturday 10:00 in New York.
    const c = scheduleConflicts({
      window: { start: at('2026-06-20T14:00:00Z'), end: at('2026-06-20T15:00:00Z') },
      week: DEFAULT_BUSINESS_HOURS,
      timeZone: 'America/New_York',
      busy: [],
    });
    expect(c).toEqual([
      { kind: 'outside_hours', start: at('2026-06-20T14:00:00Z'), end: at('2026-06-20T15:00:00Z') },
    ]);
  });
});
