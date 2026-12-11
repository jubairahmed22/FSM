import type { CurrentOrganization } from '@fsm/contracts';
import {
  displayFormatter,
  type DateFormat,
  type DisplayFormat,
  type DisplayFormatter,
  type TimeFormat,
} from '@fsm/domain';

/** The organization's language, zone and chosen date and time formats (ORG-002, CFG-001). */
export function displayFormatOf(organization: CurrentOrganization): DisplayFormat {
  return {
    locale: organization.locale,
    timeZone: organization.timezone,
    dateFormat: organization.dateFormat,
    timeFormat: organization.timeFormat,
  };
}

/** Formats dates and times as the organization chose; pass a zone for a visit booked elsewhere. */
export function formatterFor(
  organization: CurrentOrganization,
  timeZone?: string,
): DisplayFormatter {
  const format = displayFormatOf(organization);
  return displayFormatter(timeZone ? { ...format, timeZone } : format);
}

/**
 * Dates on an issued quote or invoice, written as its snapshot says (CFG-001): a document keeps
 * the format it was issued with. Calendar dates ignore the zone; pass one for an instant.
 */
export function documentDates(
  document: { locale: string; dateFormat: DateFormat },
  timeZone = 'UTC',
): DisplayFormatter {
  return displayFormatter({
    locale: document.locale,
    timeZone,
    dateFormat: document.dateFormat,
    timeFormat: 'locale',
  });
}

/** Dates in a shared report or gallery, in the zone and formats it was published with. */
export function sharedDates(content: {
  locale: string;
  timezone: string;
  dateFormat: DateFormat;
  timeFormat: TimeFormat;
}): DisplayFormatter {
  return displayFormatter({
    locale: content.locale,
    timeZone: content.timezone,
    dateFormat: content.dateFormat,
    timeFormat: content.timeFormat,
  });
}
