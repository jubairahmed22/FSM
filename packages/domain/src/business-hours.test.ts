import { describe, expect, it } from 'vitest';
import { businessHoursProblems, DEFAULT_BUSINESS_HOURS, workingDays } from './business-hours.js';

describe('[ORG-002] business hours', () => {
  it('defaults to a Monday–Friday working week', () => {
    expect(businessHoursProblems(DEFAULT_BUSINESS_HOURS)).toEqual([]);
    expect(workingDays(DEFAULT_BUSINESS_HOURS)).toEqual([1, 2, 3, 4, 5]);
  });

  it('rejects closing before opening on an open day only', () => {
    const week = DEFAULT_BUSINESS_HOURS.map((d) => ({ ...d }));
    week[0] = { ...week[0]!, start: '17:00', end: '09:00' };
    week[6] = { ...week[6]!, open: false, start: '17:00', end: '09:00' };
    expect(businessHoursProblems(week)).toEqual([
      { index: 0, field: 'end', message: 'Closing time must be after opening time' },
    ]);
  });

  it('requires seven days in Monday-to-Sunday order with HH:MM times', () => {
    expect(businessHoursProblems(DEFAULT_BUSINESS_HOURS.slice(0, 6))).toHaveLength(1);
    const swapped = [...DEFAULT_BUSINESS_HOURS].reverse();
    expect(businessHoursProblems(swapped).some((p) => p.field === 'day')).toBe(true);
    const badTime = DEFAULT_BUSINESS_HOURS.map((d) => ({ ...d, start: '8am' }));
    expect(businessHoursProblems(badTime).filter((p) => p.field === 'start')).toHaveLength(7);
  });
});
