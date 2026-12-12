import type { Metadata } from 'next';
import Link from 'next/link';
import { Map as MapIcon, ShieldAlert } from 'lucide-react';
import type { DispatchQueue, Schedule } from '@fsm/contracts';
import { instantToWallTime, wallTimeToInstant } from '@fsm/domain';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { secondaryButton } from '@/components/ui';
import { ScheduleBoard } from './schedule-board';

export const metadata: Metadata = { title: 'Schedule' };

type Search = { view?: string; date?: string; person?: string };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The current date in a time zone; evaluated per request. */
function todayIn(timeZone: string) {
  return instantToWallTime(Date.now(), timeZone).date;
}

/** Monday of the ISO week containing `date`. */
function mondayOf(date: string) {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((day + 6) % 7));
}

/**
 * SCH-001/004: the dispatch board. Days are the organization's calendar days, so a week is
 * Monday 00:00 to Monday 00:00 in its time zone, whatever the viewer's own zone.
 */
export default async function SchedulePage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireMe('/app/schedule');
  const organization = await requireActiveOrganization(me);
  const permissions = new Set(organization.membership.permissions);
  if (!permissions.has('schedule.read')) {
    return (
      <>
        <PageHeader title="Schedule" />
        <EmptyState
          icon={<ShieldAlert className="size-8" />}
          title="You do not have access to the schedule"
        >
          Your assigned visits appear on the jobs you work on. Ask an owner or admin if you need the
          full schedule.
        </EmptyState>
      </>
    );
  }
  const search = await searchParams;
  const tz = organization.timezone;
  const today = todayIn(tz);
  const view = search.view === 'day' ? 'day' : 'week';
  const date = search.date && DATE.test(search.date) ? search.date : today;
  const first = view === 'week' ? mondayOf(date) : date;
  const days = Array.from({ length: view === 'week' ? 7 : 1 }, (_, i) => addDays(first, i));
  const from = new Date(wallTimeToInstant(first, '00:00', tz)!).toISOString();
  const to = new Date(wallTimeToInstant(addDays(first, days.length), '00:00', tz)!).toISOString();
  const [{ body: schedule }, { body: queue }] = await Promise.all([
    apiGet<Schedule>(`/schedule?${new URLSearchParams({ from, to })}`, organization.id),
    apiGet<DispatchQueue>('/schedule/queue', organization.id),
  ]);

  return (
    <>
      <PageHeader
        title="Schedule"
        description="Book visits, assign technicians and see who is away. Times are in the organization’s time zone."
        actions={
          <Link href={`/app/schedule/map?date=${date}`} className={secondaryButton}>
            <MapIcon aria-hidden="true" className="size-4" />
            Map
          </Link>
        }
      />
      {schedule && queue ? (
        <ScheduleBoard
          organizationId={organization.id}
          locale={organization.locale}
          timezone={tz}
          today={today}
          view={view}
          date={date}
          days={days}
          person={search.person ?? ''}
          schedule={schedule}
          queue={queue}
          canManage={permissions.has('schedule.manage')}
          canAssign={permissions.has('job.assign')}
          canOverride={permissions.has('schedule.override_conflict')}
        />
      ) : (
        <p role="alert" className="text-body text-danger">
          The schedule could not be loaded. Reload the page to try again.
        </p>
      )}
    </>
  );
}
