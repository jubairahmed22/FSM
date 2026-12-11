/**
 * How an organization shows dates and times (ORG-002, CFG-001). "locale" follows the language and
 * region; the other choices fix the order of a numeric date, or the clock, whatever the language.
 * Money and numbers always follow the locale.
 */
export const DATE_FORMATS = ['locale', 'dmy', 'mdy', 'ymd'] as const;
export const TIME_FORMATS = ['locale', '12h', '24h'] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];
export type TimeFormat = (typeof TIME_FORMATS)[number];

export interface DisplayFormat {
  locale: string;
  /** IANA zone that instants are shown in. Calendar dates such as due dates ignore it. */
  timeZone: string;
  dateFormat: DateFormat;
  timeFormat: TimeFormat;
}

/**
 * With the locale's format: "Mar 14, 2026", "March 14, 2026", "Saturday, March 14, 2026".
 * A numeric format ignores the style, except that "full" keeps the weekday.
 */
export type DateStyle = 'medium' | 'long' | 'full';

type Instant = Date | string | number;

export interface DisplayFormatter {
  readonly format: DisplayFormat;
  /** A calendar date with no time of day, such as an invoice's due date ("2026-03-14"). */
  day(isoDate: string, style?: DateStyle): string;
  /** A span of calendar dates, such as a report period. */
  dayRange(fromIsoDate: string, toIsoDate: string, style?: DateStyle): string;
  /** The date of an instant in the zone. */
  date(at: Instant, style?: DateStyle): string;
  /** The time of day of an instant in the zone. */
  time(at: Instant): string;
  /** A wall-clock time such as business hours ("17:00"), in the chosen clock. */
  wallTime(hhmm: string): string;
  /** The date and time of an instant in the zone. */
  dateTime(at: Instant, style?: DateStyle): string;
  /** A window such as a visit; the date is shown once when both ends fall on the same day. */
  window(start: Instant, end: Instant, style?: DateStyle): string;
  /** The clock chosen in settings, for calendar labels that build their own Intl options. */
  readonly hourCycle: 'h12' | 'h23' | undefined;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function intl(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(locale, options);
    formatters.set(key, f);
  }
  return f;
}

const instant = (at: Instant) => (at instanceof Date ? at : new Date(at));
/** Calendar dates are formatted as midnight UTC so no zone can move them to another day. */
const calendarDay = (isoDate: string) => new Date(`${isoDate}T00:00:00Z`);

export function displayFormatter(format: DisplayFormat): DisplayFormatter {
  const { locale, timeZone, dateFormat, timeFormat } = format;
  const hourCycle = timeFormat === '12h' ? 'h12' : timeFormat === '24h' ? 'h23' : undefined;
  const clock: Intl.DateTimeFormatOptions = hourCycle ? { hourCycle } : {};
  const resolvedCycle = intl(locale, {
    hour: 'numeric',
    timeZone: 'UTC',
    ...clock,
  }).resolvedOptions().hourCycle;
  /** A 12-hour clock reads "9:30 am", a 24-hour one "09:30". */
  const twelveHour = resolvedCycle === 'h12' || resolvedCycle === 'h11';
  const timeOptions: Intl.DateTimeFormatOptions = {
    hour: twelveHour ? 'numeric' : '2-digit',
    minute: '2-digit',
    ...clock,
  };
  /**
   * A language whose own clock is 24-hour writes "09:30 am" when a 12-hour clock is forced on
   * its date-and-time pattern; drop that leading zero.
   */
  const join = (parts: { type: string; value: string }[]) =>
    parts
      .map((p) => (twelveHour && p.type === 'hour' ? p.value.replace(/^0(?=\d)/, '') : p.value))
      .join('');

  function numeric(at: Date, zone: string, style: DateStyle): string {
    const p: Record<string, string> = {};
    for (const part of intl(locale, {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(at)) {
      p[part.type] = part.value;
    }
    const text =
      dateFormat === 'dmy'
        ? `${p.day}/${p.month}/${p.year}`
        : dateFormat === 'mdy'
          ? `${p.month}/${p.day}/${p.year}`
          : `${p.year}-${p.month}-${p.day}`;
    if (style !== 'full') return text;
    return `${intl(locale, { timeZone: zone, weekday: 'long' }).format(at)} ${text}`;
  }

  const dateIn = (at: Date, zone: string, style: DateStyle) =>
    dateFormat === 'locale'
      ? intl(locale, { dateStyle: style, timeZone: zone }).format(at)
      : numeric(at, zone, style);
  const timeIn = (at: Date, zone: string) =>
    intl(locale, { ...timeOptions, timeZone: zone }).format(at);
  const time = (at: Instant) => timeIn(instant(at), timeZone);
  const localeDateTime = (style: DateStyle) =>
    intl(locale, { dateStyle: style, timeStyle: 'short', timeZone, ...clock });

  return {
    format,
    hourCycle,
    day: (isoDate, style = 'medium') => dateIn(calendarDay(isoDate), 'UTC', style),
    dayRange(from, to, style = 'medium') {
      if (dateFormat === 'locale') {
        return intl(locale, { dateStyle: style, timeZone: 'UTC' }).formatRange(
          calendarDay(from),
          calendarDay(to),
        );
      }
      const a = numeric(calendarDay(from), 'UTC', style);
      return from === to ? a : `${a} – ${numeric(calendarDay(to), 'UTC', style)}`;
    },
    date: (at, style = 'medium') => dateIn(instant(at), timeZone, style),
    time,
    wallTime(hhmm) {
      const [hours, minutes] = hhmm.split(':').map(Number);
      return timeIn(new Date(Date.UTC(2000, 0, 1, hours ?? 0, minutes ?? 0)), 'UTC');
    },
    dateTime: (at, style = 'medium') =>
      dateFormat === 'locale'
        ? join(localeDateTime(style).formatToParts(instant(at)))
        : `${numeric(instant(at), timeZone, style)} ${time(at)}`,
    window(start, end, style = 'medium') {
      const a = instant(start);
      const b = instant(end);
      if (dateFormat === 'locale') return join(localeDateTime(style).formatRangeToParts(a, b));
      const dayA = numeric(a, timeZone, style);
      const dayB = numeric(b, timeZone, style);
      return dayA === dayB
        ? `${dayA} ${time(a)}–${time(b)}`
        : `${dayA} ${time(a)} – ${dayB} ${time(b)}`;
    },
  };
}
