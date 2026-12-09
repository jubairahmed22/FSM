/** ISO weekday: 1 = Monday … 7 = Sunday. */
export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface BusinessDay {
  day: IsoWeekday;
  open: boolean;
  /** Local time in the organization's time zone, "HH:MM" (24-hour). */
  start: string;
  end: string;
}

export const ISO_WEEKDAYS: readonly IsoWeekday[] = [1, 2, 3, 4, 5, 6, 7];

/** New organizations open Monday–Friday, 08:00–17:00 (ORG-002 default; editable). */
export const DEFAULT_BUSINESS_HOURS: readonly BusinessDay[] = ISO_WEEKDAYS.map((day) => ({
  day,
  open: day <= 5,
  start: '08:00',
  end: '17:00',
}));

const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Problems with a week of business hours, as `{ index, field, message }`; empty when valid. */
export function businessHoursProblems(week: readonly BusinessDay[]) {
  const problems: { index: number; field: 'day' | 'start' | 'end'; message: string }[] = [];
  if (week.length !== 7)
    return [{ index: 0, field: 'day' as const, message: 'Give all seven days' }];
  week.forEach((d, index) => {
    if (d.day !== ISO_WEEKDAYS[index]) {
      problems.push({ index, field: 'day', message: 'Days must be Monday to Sunday, in order' });
    }
    if (!HH_MM.test(d.start)) problems.push({ index, field: 'start', message: 'Use HH:MM' });
    if (!HH_MM.test(d.end)) problems.push({ index, field: 'end', message: 'Use HH:MM' });
    if (d.open && HH_MM.test(d.start) && HH_MM.test(d.end) && d.end <= d.start) {
      problems.push({ index, field: 'end', message: 'Closing time must be after opening time' });
    }
  });
  return problems;
}

/** Working week = the open days (used by scheduling, EPIC-08). */
export function workingDays(week: readonly BusinessDay[]): IsoWeekday[] {
  return week.filter((d) => d.open).map((d) => d.day);
}
