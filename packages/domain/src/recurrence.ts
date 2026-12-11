import { wallTimeToInstant } from './zoned-time.js';

/**
 * Recurring visits (SCH-008). A series repeats a local wall-clock time ("every Tuesday at
 * 09:00") in the visit's IANA zone, so a 09:00 visit stays at 09:00 across a DST change; the
 * duration is elapsed time. Occurrences are identified by their local date, which makes
 * generation idempotent: generating twice yields the same dates.
 */

export const RECURRENCE_FREQUENCIES = ['daily', 'weekly', 'monthly'] as const;
export type RecurrenceFrequency = (typeof RECURRENCE_FREQUENCIES)[number];

/** A series never has more occurrences than this; longer contracts are new series. */
export const MAX_OCCURRENCES = 200;

export interface RecurrenceRule {
  frequency: RecurrenceFrequency;
  /** Every n days, weeks or months. */
  interval: number;
  /** ISO weekdays (1 = Monday … 7 = Sunday) for weekly rules; the start date's weekday if empty. */
  weekdays: readonly number[];
  /** First possible occurrence, "YYYY-MM-DD" in the series' zone. */
  startDate: string;
  end: { type: 'count'; count: number } | { type: 'until'; until: string };
}

const DAY = 86_400_000;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseDate(date: string): number | null {
  const m = DATE.exec(date);
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(ms).toISOString().slice(0, 10) === date ? ms : null;
}

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** ISO weekday of a UTC-midnight date value. */
const weekdayOf = (ms: number) => ((new Date(ms).getUTCDay() + 6) % 7) + 1;

export type RecurrenceProblem =
  | 'invalid_start'
  | 'invalid_interval'
  | 'invalid_weekdays'
  | 'invalid_end'
  | 'until_before_start'
  | 'too_many_occurrences'
  | 'no_occurrences';

/**
 * The local dates of a rule's occurrences, in order. Monthly rules repeat on the start date's
 * day of the month; months without that day (the 31st in April) are skipped, not moved.
 */
export function occurrenceDates(
  rule: RecurrenceRule,
): { ok: true; dates: string[] } | { ok: false; problem: RecurrenceProblem } {
  const start = parseDate(rule.startDate);
  if (start === null) return { ok: false, problem: 'invalid_start' };
  if (!Number.isInteger(rule.interval) || rule.interval < 1 || rule.interval > 52) {
    return { ok: false, problem: 'invalid_interval' };
  }
  if (rule.weekdays.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) {
    return { ok: false, problem: 'invalid_weekdays' };
  }
  let limit: number;
  let until: number | null = null;
  if (rule.end.type === 'count') {
    if (!Number.isInteger(rule.end.count) || rule.end.count < 1) {
      return { ok: false, problem: 'invalid_end' };
    }
    if (rule.end.count > MAX_OCCURRENCES) return { ok: false, problem: 'too_many_occurrences' };
    limit = rule.end.count;
  } else {
    until = parseDate(rule.end.until);
    if (until === null) return { ok: false, problem: 'invalid_end' };
    if (until < start) return { ok: false, problem: 'until_before_start' };
    limit = MAX_OCCURRENCES + 1;
  }

  const dates: string[] = [];
  const push = (ms: number) => {
    if (until !== null && ms > until) return false;
    dates.push(iso(ms));
    return dates.length < limit;
  };

  if (rule.frequency === 'daily') {
    for (let ms = start; push(ms); ms += rule.interval * DAY);
  } else if (rule.frequency === 'weekly') {
    const days = [...new Set(rule.weekdays.length > 0 ? rule.weekdays : [weekdayOf(start)])].sort(
      (a, b) => a - b,
    );
    const monday = start - (weekdayOf(start) - 1) * DAY;
    outer: for (let week = monday; ; week += rule.interval * 7 * DAY) {
      for (const d of days) {
        const ms = week + (d - 1) * DAY;
        if (ms < start) continue;
        if (!push(ms)) break outer;
      }
    }
  } else {
    const s = new Date(start);
    const day = s.getUTCDate();
    // Stop once the month index runs past what any end could reach (until or count × interval).
    for (let i = 0; i <= limit * 12 * rule.interval; i += rule.interval) {
      const ms = Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + i, day);
      if (new Date(ms).getUTCDate() !== day) continue; // that month has no such day
      if (!push(ms)) break;
    }
  }

  if (dates.length > MAX_OCCURRENCES) return { ok: false, problem: 'too_many_occurrences' };
  if (dates.length === 0) return { ok: false, problem: 'no_occurrences' };
  return { ok: true, dates };
}

/**
 * The UTC window of one occurrence: the local start time on that date in the zone (a time
 * skipped by a DST jump moves to just after the gap), lasting `durationMinutes` of real time.
 */
export function occurrenceWindow(
  date: string,
  startTime: string,
  durationMinutes: number,
  timeZone: string,
): { start: number; end: number } | null {
  const start = wallTimeToInstant(date, startTime, timeZone);
  if (start === null) return null;
  return { start, end: start + durationMinutes * 60_000 };
}

/** A short description such as "Every 2 weeks on Mon, Thu · 6 visits". */
export function describeRecurrence(rule: RecurrenceRule): string {
  const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const unit = { daily: 'day', weekly: 'week', monthly: 'month' }[rule.frequency];
  let text = rule.interval === 1 ? `Every ${unit}` : `Every ${rule.interval} ${unit}s`;
  if (rule.frequency === 'weekly' && rule.weekdays.length > 0) {
    text += ` on ${[...rule.weekdays]
      .sort((a, b) => a - b)
      .map((d) => names[d - 1])
      .join(', ')}`;
  }
  if (rule.frequency === 'monthly') text += ` on day ${Number(rule.startDate.slice(8, 10))}`;
  return rule.end.type === 'count'
    ? `${text} · ${rule.end.count} visit${rule.end.count === 1 ? '' : 's'}`
    : `${text} · until ${rule.end.until}`;
}
