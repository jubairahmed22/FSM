import { describe, expect, it } from 'vitest';
import { displayFormatter, type DisplayFormat } from './display-format.js';

// ICU separates "3:30" and "PM", and the ends of a range, with narrow or thin spaces; compare text.
const plain = (s: string) => s.replace(/\s/g, ' ');
const at = (format: Partial<DisplayFormat>) =>
  displayFormatter({
    locale: 'en-US',
    timeZone: 'America/Chicago',
    dateFormat: 'locale',
    timeFormat: 'locale',
    ...format,
  });

// 15:30 in Chicago on Saturday 14 March 2026 (CDT, UTC−5).
const AFTERNOON = '2026-03-14T20:30:00Z';
const EVENING = '2026-03-14T22:00:00Z';

describe('[ORG-002][CFG-001] date and time formats', () => {
  it('follows the language and region by default', () => {
    const f = at({});
    expect(f.day('2026-03-14')).toBe('Mar 14, 2026');
    expect(f.day('2026-03-14', 'long')).toBe('March 14, 2026');
    expect(plain(f.dateTime(AFTERNOON))).toBe('Mar 14, 2026, 3:30 PM');
    expect(plain(at({ locale: 'en-GB' }).dateTime(AFTERNOON))).toBe('14 Mar 2026, 15:30');
    expect(f.hourCycle).toBeUndefined();
  });

  it('puts numeric dates in the chosen order, whatever the language', () => {
    expect(at({ dateFormat: 'dmy' }).day('2026-03-04')).toBe('04/03/2026');
    expect(at({ dateFormat: 'mdy', locale: 'en-GB' }).day('2026-03-04')).toBe('03/04/2026');
    expect(at({ dateFormat: 'ymd', locale: 'fr-FR' }).day('2026-03-04', 'long')).toBe('2026-03-04');
    // "full" keeps the weekday in the locale's language.
    expect(at({ dateFormat: 'dmy' }).day('2026-03-14', 'full')).toBe('Saturday 14/03/2026');
    expect(at({ dateFormat: 'dmy', locale: 'fr-FR' }).day('2026-03-14', 'full')).toBe(
      'samedi 14/03/2026',
    );
  });

  it('shows instants in the zone, so a late evening stays on its own day', () => {
    // 22:30 on the 13th in Chicago is already the 14th in UTC.
    const late = '2026-03-14T03:30:00Z';
    expect(at({ dateFormat: 'ymd' }).date(late)).toBe('2026-03-13');
    expect(at({ dateFormat: 'ymd', timeZone: 'UTC' }).date(late)).toBe('2026-03-14');
    // Calendar dates never move with the zone.
    expect(at({ dateFormat: 'ymd', timeZone: 'Pacific/Kiritimati' }).day('2026-03-14')).toBe(
      '2026-03-14',
    );
  });

  it('uses the chosen clock', () => {
    expect(plain(at({ timeFormat: '24h' }).time(AFTERNOON))).toBe('15:30');
    // A 12-hour clock has no leading zero, even where the language's own clock is 24-hour.
    const british12 = at({ timeFormat: '12h', locale: 'en-GB' });
    expect(plain(british12.time(AFTERNOON))).toBe('3:30 pm');
    expect(plain(british12.dateTime(AFTERNOON))).toBe('14 Mar 2026, 3:30 pm');
    expect(plain(british12.window(AFTERNOON, EVENING))).toBe('14 Mar 2026, 3:30 – 5:00 pm');
    expect(plain(at({ timeFormat: '24h' }).time('2026-03-14T14:05:00Z'))).toBe('09:05');
    // Business hours are wall-clock times, written in the same clock.
    expect(plain(at({}).wallTime('17:00'))).toBe('5:00 PM');
    expect(plain(at({ locale: 'en-GB' }).wallTime('08:30'))).toBe('08:30');
    // Midnight on a 24-hour clock is 00:00, not 24:00.
    expect(plain(at({ timeFormat: '24h' }).time('2026-03-15T05:00:00Z'))).toBe('00:00');
    expect(at({ timeFormat: '24h' }).hourCycle).toBe('h23');
    expect(plain(at({ dateFormat: 'dmy', timeFormat: '24h' }).dateTime(AFTERNOON))).toBe(
      '14/03/2026 15:30',
    );
  });

  it('shows a window with one date when both ends fall on the same day', () => {
    const f = at({ dateFormat: 'dmy', timeFormat: '24h' });
    expect(plain(f.window(AFTERNOON, EVENING))).toBe('14/03/2026 15:30–17:00');
    expect(plain(f.window(AFTERNOON, '2026-03-15T15:00:00Z'))).toBe(
      '14/03/2026 15:30 – 15/03/2026 10:00',
    );
    expect(plain(f.window(AFTERNOON, EVENING, 'full'))).toBe('Saturday 14/03/2026 15:30–17:00');
    // The locale's own range format is used by default.
    const native = new Intl.DateTimeFormat('en-US', {
      dateStyle: 'full',
      timeStyle: 'short',
      timeZone: 'America/Chicago',
    }).formatRange(new Date(AFTERNOON), new Date(EVENING));
    expect(at({}).window(AFTERNOON, EVENING, 'full')).toBe(native);
  });

  it('shows a period of days', () => {
    expect(plain(at({}).dayRange('2026-03-01', '2026-03-31'))).toBe('Mar 1 – 31, 2026');
    expect(at({ dateFormat: 'ymd' }).dayRange('2026-03-01', '2026-03-31')).toBe(
      '2026-03-01 – 2026-03-31',
    );
    expect(at({ dateFormat: 'ymd' }).dayRange('2026-03-01', '2026-03-01')).toBe('2026-03-01');
  });
});
