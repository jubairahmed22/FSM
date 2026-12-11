import { displayFormatter, type DisplayFormatter } from '@fsm/domain';
import { eq, organizations, organizationSettings, type Transaction } from '@fsm/database';

/**
 * The organization's current language, zone and date and time formats (ORG-002, CFG-001), for
 * text written now, such as emails. Issued documents use the formats frozen in their snapshot.
 * `timeZone` overrides the organization's zone, e.g. for a visit booked in another zone.
 */
export async function organizationFormatter(
  tx: Transaction,
  organizationId: string,
  timeZone?: string,
): Promise<DisplayFormatter> {
  const [row] = await tx
    .select({
      locale: organizations.locale,
      timezone: organizations.timezone,
      dateFormat: organizationSettings.dateFormat,
      timeFormat: organizationSettings.timeFormat,
    })
    .from(organizations)
    .innerJoin(organizationSettings, eq(organizationSettings.organizationId, organizations.id))
    .where(eq(organizations.id, organizationId));
  return displayFormatter({
    locale: row!.locale,
    timeZone: timeZone ?? row!.timezone,
    dateFormat: row!.dateFormat,
    timeFormat: row!.timeFormat,
  });
}
