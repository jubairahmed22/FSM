import type { Metadata } from 'next';
import type { FieldVisitSummary } from '@fsm/contracts';
import { instantToWallTime, wallTimeToInstant } from '@fsm/domain';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { displayFormatOf } from '@/lib/format';
import { FieldCacheWriter } from '../field-cache-writer';
import { TodayList, addDays, offlineVisitIds } from './today-list';

export const metadata: Metadata = { title: 'Today' };

const DAYS_AHEAD = 7;

/** The current date in a time zone; evaluated per request. */
function todayIn(timeZone: string) {
  return instantToWallTime(Date.now(), timeZone).date;
}

/**
 * TEC-001: the technician's assigned visits, today first, then the next week, with anything
 * still under way from earlier at the top. Days are the organization's calendar days.
 */
export default async function FieldTodayPage() {
  const me = await requireMe('/field/today');
  const organization = await requireActiveOrganization(me);
  const tz = organization.timezone;
  const today = todayIn(tz);
  const from = new Date(wallTimeToInstant(today, '00:00', tz)!).toISOString();
  const to = new Date(wallTimeToInstant(addDays(today, DAYS_AHEAD), '00:00', tz)!).toISOString();
  const { body } = await apiGet<{ data: FieldVisitSummary[] }>(
    `/field/visits?${new URLSearchParams({ from, to })}`,
    organization.id,
  );

  if (!body) {
    return (
      <>
        <h1 className="mb-4 text-title font-semibold">Today</h1>
        <p role="alert" className="text-body text-danger">
          Your visits could not be loaded. Check your connection and reload.
        </p>
      </>
    );
  }

  const format = displayFormatOf(organization);
  return (
    <>
      <h1 className="mb-4 text-title font-semibold">Today</h1>
      <TodayList visits={body.data} today={today} format={format} />
      <FieldCacheWriter
        kind="today"
        meta={{
          userId: me.user.id,
          organizationId: organization.id,
          permissions: organization.membership.permissions,
          format,
        }}
        today={today}
        visits={body.data}
        detailIds={offlineVisitIds(body.data, today, tz)}
      />
    </>
  );
}
