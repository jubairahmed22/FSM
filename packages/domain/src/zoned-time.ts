/**
 * Wall-clock time in an IANA zone ↔ UTC instants (PRD 8.2: store UTC plus the zone).
 * Appointments are entered as a local date and time in the visit's zone; DST is handled by
 * the platform's time-zone database, not by fixed offsets.
 */

const formatters = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(timeZone: string) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The zone's wall clock at an instant, as "YYYY-MM-DD" and "HH:MM". */
export function instantToWallTime(instantMs: number, timeZone: string) {
  const p = Object.fromEntries(
    partsFormatter(timeZone)
      .formatToParts(new Date(instantMs))
      .map((x) => [x.type, x.value]),
  );
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/** Offset of the zone from UTC at an instant, in minutes (e.g. +60 for Paris in winter). */
export function zoneOffsetMinutes(instantMs: number, timeZone: string): number {
  const p = Object.fromEntries(
    partsFormatter(timeZone)
      .formatToParts(new Date(instantMs))
      .map((x) => [x.type, Number(x.value)]),
  );
  const asUtc = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
  return Math.round((asUtc - Math.floor(instantMs / 1000) * 1000) / 60_000);
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * The instant at which the zone's clock shows `date` `time`. A time skipped by a DST jump
 * resolves to the instant just after the gap (02:30 on a spring-forward night → 03:30); a time
 * that occurs twice resolves to the earlier one. Returns null for malformed input.
 */
export function wallTimeToInstant(date: string, time: string, timeZone: string): number | null {
  const d = DATE.exec(date);
  const t = TIME.exec(time);
  if (!d || !t) return null;
  const wall = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]), Number(t[2]));
  if (Number.isNaN(wall) || new Date(wall).toISOString().slice(0, 10) !== date) return null;
  // Try the offsets in force just before and after the wall time; prefer the earlier valid one.
  const candidates = [-1, 1]
    .map((side) => wall - zoneOffsetMinutes(wall + side * 86_400_000 * 0.5, timeZone) * 60_000)
    .sort((a, b) => a - b);
  for (const instant of candidates) {
    const back = instantToWallTime(instant, timeZone);
    if (back.date === date && back.time === time) return instant;
  }
  // In a DST gap: the clock never shows this time; move forward by the gap.
  return wall - zoneOffsetMinutes(wall - 43_200_000, timeZone) * 60_000;
}
