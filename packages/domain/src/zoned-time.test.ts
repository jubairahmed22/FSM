import { describe, expect, it } from 'vitest';
import { instantToWallTime, wallTimeToInstant, zoneOffsetMinutes } from './zoned-time.js';

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

describe('[SCH-005][PRD 8.2] wall-clock times in IANA zones', () => {
  it('converts ordinary local times both ways', () => {
    expect(iso(wallTimeToInstant('2026-01-15', '09:00', 'Europe/Paris'))).toBe(
      '2026-01-15T08:00:00.000Z',
    );
    expect(iso(wallTimeToInstant('2026-07-15', '09:00', 'Europe/Paris'))).toBe(
      '2026-07-15T07:00:00.000Z',
    );
    expect(iso(wallTimeToInstant('2026-07-15', '09:00', 'America/New_York'))).toBe(
      '2026-07-15T13:00:00.000Z',
    );
    expect(iso(wallTimeToInstant('2026-07-15', '09:00', 'Asia/Kolkata'))).toBe(
      '2026-07-15T03:30:00.000Z',
    );
    expect(instantToWallTime(Date.parse('2026-07-15T13:00:00Z'), 'America/New_York')).toEqual({
      date: '2026-07-15',
      time: '09:00',
    });
    expect(zoneOffsetMinutes(Date.parse('2026-01-15T12:00:00Z'), 'America/New_York')).toBe(-300);
  });

  it('handles the spring-forward gap and the fall-back overlap', () => {
    // US clocks jump 02:00 → 03:00 on 2026-03-08: 02:30 does not exist.
    expect(iso(wallTimeToInstant('2026-03-08', '02:30', 'America/New_York'))).toBe(
      '2026-03-08T07:30:00.000Z',
    );
    expect(iso(wallTimeToInstant('2026-03-08', '03:30', 'America/New_York'))).toBe(
      '2026-03-08T07:30:00.000Z',
    );
    // 01:30 happens twice on 2026-11-01; the earlier (EDT) instant wins.
    expect(iso(wallTimeToInstant('2026-11-01', '01:30', 'America/New_York'))).toBe(
      '2026-11-01T05:30:00.000Z',
    );
    // A day-long visit across the change is 25 hours of real time.
    const start = wallTimeToInstant('2026-10-25', '00:00', 'Europe/London')!;
    const end = wallTimeToInstant('2026-10-26', '00:00', 'Europe/London')!;
    expect((end - start) / 3_600_000).toBe(25);
  });

  it('rejects malformed dates and times', () => {
    expect(wallTimeToInstant('2026-02-30', '09:00', 'UTC')).toBeNull();
    expect(wallTimeToInstant('2026-02-10', '24:00', 'UTC')).toBeNull();
    expect(wallTimeToInstant('10/02/2026', '09:00', 'UTC')).toBeNull();
  });
});
