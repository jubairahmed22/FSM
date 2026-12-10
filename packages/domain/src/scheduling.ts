import type { BusinessDay, IsoWeekday } from './business-hours.js';
import { instantToWallTime, wallTimeToInstant } from './zoned-time.js';

/**
 * Availability and conflict detection (SCH-003, SCH-005, TEAM-002). Pure functions over UTC
 * instants; working hours are local wall-clock times in a person's time zone, turned into
 * instants day by day so daylight-saving changes are respected.
 */

export interface Interval {
  start: number;
  end: number;
}

const DAY_MS = 86_400_000;

function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function isoWeekday(date: string): IsoWeekday {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return (day === 0 ? 7 : day) as IsoWeekday;
}

/**
 * The working intervals of a week pattern that touch [from, to), as instants. Each local day
 * from the day before `from` to the day after `to` is resolved separately, so a 08:00–17:00
 * day stays 08:00–17:00 on both sides of a daylight-saving change.
 */
export function workingIntervals(
  week: readonly BusinessDay[],
  timeZone: string,
  from: number,
  to: number,
): Interval[] {
  const out: Interval[] = [];
  const first = addDays(instantToWallTime(from, timeZone).date, -1);
  const last = addDays(instantToWallTime(to, timeZone).date, 1);
  for (let date = first; date <= last; date = addDays(date, 1)) {
    const day = week[isoWeekday(date) - 1];
    if (!day?.open) continue;
    const start = wallTimeToInstant(date, day.start, timeZone);
    const end = wallTimeToInstant(date, day.end, timeZone);
    if (start === null || end === null || end <= start) continue;
    if (end > from && start < to) out.push({ start, end });
  }
  return out;
}

/** The parts of [start, end) not covered by `cover` (which need not be sorted). */
export function uncovered(window: Interval, cover: readonly Interval[]): Interval[] {
  const sorted = [...cover].sort((a, b) => a.start - b.start);
  const gaps: Interval[] = [];
  let cursor = window.start;
  for (const c of sorted) {
    if (c.end <= cursor) continue;
    if (c.start >= window.end) break;
    if (c.start > cursor) gaps.push({ start: cursor, end: Math.min(c.start, window.end) });
    cursor = Math.max(cursor, c.end);
    if (cursor >= window.end) break;
  }
  if (cursor < window.end) gaps.push({ start: cursor, end: window.end });
  return gaps;
}

export function overlaps(a: Interval, b: Interval) {
  return a.start < b.end && b.start < a.end;
}

export type BusyKind = 'visit' | 'time_off' | 'block';

export interface BusyEntry extends Interval {
  kind: BusyKind;
  id: string;
  /** Human-readable label, e.g. "J-0012 Boiler service" or "Dentist". */
  label: string;
}

export type ScheduleConflict =
  | { kind: 'overlap'; visitId: string; label: string; start: number; end: number }
  | { kind: 'time_off' | 'block'; blockId: string; label: string; start: number; end: number }
  | { kind: 'outside_hours'; start: number; end: number };

/** Overlaps, time off and blocks need a permitted override; working hours only warn. */
export function isBlockingConflict(conflict: ScheduleConflict) {
  return conflict.kind !== 'outside_hours';
}

/**
 * What stands in the way of one person working [start, end): other visits, time off, manual
 * blocks, and any part of the window outside their working hours. Entries for `ignoreVisitId`
 * (the visit being rescheduled) are skipped. Results are ordered by start time.
 */
export function scheduleConflicts(input: {
  window: Interval;
  week: readonly BusinessDay[];
  timeZone: string;
  busy: readonly BusyEntry[];
  ignoreVisitId?: string | null;
}): ScheduleConflict[] {
  const { window } = input;
  const conflicts: ScheduleConflict[] = [];
  for (const b of input.busy) {
    if (!overlaps(window, b)) continue;
    if (b.kind === 'visit') {
      if (b.id === input.ignoreVisitId) continue;
      conflicts.push({
        kind: 'overlap',
        visitId: b.id,
        label: b.label,
        start: b.start,
        end: b.end,
      });
    } else {
      conflicts.push({ kind: b.kind, blockId: b.id, label: b.label, start: b.start, end: b.end });
    }
  }
  const hours = workingIntervals(
    input.week,
    input.timeZone,
    window.start - DAY_MS,
    window.end + DAY_MS,
  );
  for (const gap of uncovered(window, hours)) {
    conflicts.push({ kind: 'outside_hours', start: gap.start, end: gap.end });
  }
  return conflicts.sort((a, b) => a.start - b.start);
}

function clock(instant: number, timeZone: string) {
  const w = instantToWallTime(instant, timeZone);
  return `${w.date} ${w.time}`;
}

/** One sentence explaining a conflict, in the given zone (SCH-003: visible and explainable). */
export function describeConflict(c: ScheduleConflict, timeZone: string): string {
  const span = `${clock(c.start, timeZone)}–${instantToWallTime(c.end, timeZone).time}`;
  switch (c.kind) {
    case 'overlap':
      return `Already booked on ${c.label} (${span})`;
    case 'time_off':
      return `On time off: ${c.label} (${span})`;
    case 'block':
      return `Blocked: ${c.label} (${span})`;
    case 'outside_hours':
      return `Outside working hours (${span})`;
  }
}
