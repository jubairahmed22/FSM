import type { Metadata } from 'next';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, ShieldAlert } from 'lucide-react';
import type { Schedule, ScheduleVisit } from '@fsm/contracts';
import { instantToWallTime, wallTimeToInstant } from '@fsm/domain';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { formatterFor } from '@/lib/format';
import { mapConfig } from '@/lib/map';
import { secondaryButton, textLink } from '@/components/ui';
import { MarkerMap, type MapItem } from '@/components/marker-map';

export const metadata: Metadata = { title: 'Schedule map' };

type Search = { date?: string; person?: string };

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

/**
 * SCH-006: one day's visits on a map, with who is assigned. It reads the same schedule the
 * board does, so the same permission applies, and a visit only shows as a pin when its service
 * location has a recorded position. The list below the map carries everything the map shows.
 */
export default async function ScheduleMapPage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireMe('/app/schedule/map');
  const organization = await requireActiveOrganization(me);
  const permissions = new Set(organization.membership.permissions);
  if (!permissions.has('schedule.read')) {
    return (
      <>
        <PageHeader title="Schedule map" />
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
  const date = search.date && DATE.test(search.date) ? search.date : today;
  const from = new Date(wallTimeToInstant(date, '00:00', tz)!).toISOString();
  const to = new Date(wallTimeToInstant(addDays(date, 1), '00:00', tz)!).toISOString();
  const { body: schedule } = await apiGet<Schedule>(
    `/schedule?${new URLSearchParams({ from, to })}`,
    organization.id,
  );
  const format = formatterFor(organization);
  const people = new Map<string, string>();
  for (const v of schedule?.visits ?? []) {
    for (const a of v.assignments) people.set(a.userId, a.name);
  }
  const person = search.person && people.has(search.person) ? search.person : '';
  const visits = (schedule?.visits ?? [])
    .filter((v) => v.status !== 'cancelled')
    .filter((v) => !person || v.assignments.some((a) => a.userId === person))
    .sort((a, b) => (a.startAt ?? '').localeCompare(b.startAt ?? ''));
  const when = (v: ScheduleVisit) =>
    v.startAt && v.endAt ? format.window(v.startAt, v.endAt) : 'No time set';
  const crew = (v: ScheduleVisit) =>
    v.assignments.length ? v.assignments.map((a) => a.name).join(', ') : 'Unassigned';
  const items: MapItem[] = visits.flatMap((v) =>
    v.coordinates
      ? [
          {
            id: v.id,
            latitude: v.coordinates.latitude,
            longitude: v.coordinates.longitude,
            title: `${v.job.number} · ${v.customer.name}`,
            detail: `${when(v)} · ${crew(v)} · ${v.location}`,
            href: `/app/jobs/${v.job.id}`,
          },
        ]
      : [],
  );
  const unplaced = visits.filter((v) => !v.coordinates);
  const link = (d: string) =>
    `/app/schedule/map?${new URLSearchParams({ date: d, ...(person ? { person } : {}) })}`;
  const { tilesUrl, attribution } = mapConfig();

  return (
    <>
      <PageHeader
        title="Schedule map"
        description="Where the day’s visits are and who is assigned. Only locations with a recorded map position are pinned."
        actions={
          <Link href={`/app/schedule?view=day&date=${date}`} className={secondaryButton}>
            Back to the board
          </Link>
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <nav aria-label="Day" className="flex items-center gap-2">
          <Link
            href={link(addDays(date, -1))}
            className={secondaryButton}
            aria-label="Previous day"
          >
            <ChevronLeft aria-hidden="true" className="size-4" />
          </Link>
          <p className="min-w-40 text-center font-medium" aria-live="polite">
            {format.day(date)}
          </p>
          <Link href={link(addDays(date, 1))} className={secondaryButton} aria-label="Next day">
            <ChevronRight aria-hidden="true" className="size-4" />
          </Link>
          {date !== today ? (
            <Link href={link(today)} className={textLink}>
              Today
            </Link>
          ) : null}
        </nav>
        <form action="/app/schedule/map" className="flex items-end gap-2">
          <input type="hidden" name="date" value={date} />
          <label className="flex flex-col gap-1 text-label font-medium">
            Technician
            <select
              name="person"
              defaultValue={person}
              className="h-10 rounded-md border border-border-strong bg-surface px-2 text-body font-normal"
            >
              <option value="">Everyone</option>
              {[...people].map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className={secondaryButton}>
            Show
          </button>
        </form>
      </div>
      {!schedule ? (
        <p role="alert" className="text-body text-danger">
          The schedule could not be loaded. The board and job list are still available.
        </p>
      ) : visits.length === 0 ? (
        <p className="text-body text-secondary">No visits are booked for this day.</p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
          <div>
            {items.length ? (
              <MarkerMap
                label="Visits on the map"
                items={items}
                tilesUrl={tilesUrl}
                attribution={attribution}
              />
            ) : (
              <p className="rounded-md border border-border p-4 text-body text-secondary">
                None of these locations has a map position yet. Add one on the customer’s service
                location.
              </p>
            )}
          </div>
          <section aria-labelledby="visit-list">
            <h2 id="visit-list" className="mb-2 text-title-sm font-semibold">
              Visits ({visits.length})
            </h2>
            <ol className="grid gap-2">
              {visits.map((v) => (
                <li
                  key={v.id}
                  className="rounded-md border border-border p-3"
                  data-testid="map-visit-row"
                >
                  <Link href={`/app/jobs/${v.job.id}`} className="font-medium text-brand underline">
                    {v.job.number} · {v.job.title}
                  </Link>
                  <p className="text-label">{v.customer.name}</p>
                  <p className="text-label text-secondary">{when(v)}</p>
                  <p className="text-label text-secondary">{v.location}</p>
                  <p className="text-label">Assigned: {crew(v)}</p>
                  {v.coordinates ? null : (
                    <p className="text-caption text-secondary">Not on the map: no position</p>
                  )}
                </li>
              ))}
            </ol>
            {unplaced.length ? (
              <p className="mt-2 text-caption text-secondary">
                {unplaced.length} of {visits.length} visits have no map position.
              </p>
            ) : null}
          </section>
        </div>
      )}
    </>
  );
}
