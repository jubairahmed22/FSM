import type { Metadata } from 'next';
import Link from 'next/link';
import { CalendarCheck, ChevronRight, MapPin } from 'lucide-react';
import type { FieldVisitSummary } from '@fsm/contracts';
import { instantToWallTime, wallTimeToInstant } from '@fsm/domain';
import { EmptyState } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { PRIORITY_LABELS, VisitStatusBadge, formatWindow } from '../../app/jobs/status';
import { displayFormatOf } from '@/lib/format';

export const metadata: Metadata = { title: 'Today' };

const DAYS_AHEAD = 7;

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

  const groups = new Map<string, FieldVisitSummary[]>();
  for (const visit of body.data) {
    const date = visit.startAt ? instantToWallTime(Date.parse(visit.startAt), tz).date : today;
    const key = date < today ? today : date;
    groups.set(key, [...(groups.get(key) ?? []), visit]);
  }
  const heading = new Intl.DateTimeFormat(organization.locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });
  const label = (date: string) =>
    date === today
      ? 'Today'
      : date === addDays(today, 1)
        ? 'Tomorrow'
        : heading.format(new Date(`${date}T00:00:00Z`));

  return (
    <>
      <h1 className="mb-4 text-title font-semibold">Today</h1>
      {!groups.has(today) && (
        <EmptyState icon={<CalendarCheck className="size-8" />} title="No visits today">
          Nothing is booked for you today.
          {body.data.length > 0 ? ' Your next visits are below.' : ''}
        </EmptyState>
      )}
      {[...groups.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, visits]) => (
          <section key={date} aria-labelledby={`day-${date}`} className="mb-6">
            <h2 id={`day-${date}`} className="mb-2 text-label font-semibold text-secondary">
              {label(date)}
            </h2>
            <ul className="flex flex-col gap-2">
              {visits.map((v) => (
                <li key={v.id}>
                  <Link
                    href={`/field/visits/${v.id}`}
                    aria-label={`${v.job.number} ${v.job.title}, ${v.customer.name}`}
                    className="flex items-center gap-3 rounded-md border border-border bg-surface p-3 hover:border-brand"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-caption text-secondary">{v.job.number}</span>
                        <VisitStatusBadge status={v.status} />
                        {v.job.priority === 'high' || v.job.priority === 'urgent' ? (
                          <span className="text-caption font-medium text-danger">
                            {PRIORITY_LABELS[v.job.priority]} priority
                          </span>
                        ) : null}
                      </div>
                      <p className="truncate text-body font-medium">{v.job.title}</p>
                      <p className="text-caption text-secondary">
                        {v.startAt && v.endAt
                          ? formatWindow(
                              displayFormatOf(organization),
                              { startAt: v.startAt, endAt: v.endAt, timezone: v.timezone },
                              v.timezone !== tz,
                            )
                          : 'Not booked'}
                      </p>
                      <p className="flex items-center gap-1 truncate text-caption text-secondary">
                        <MapPin aria-hidden="true" className="size-3.5 shrink-0" />
                        {v.customer.name} · {v.location.label}
                      </p>
                    </div>
                    <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-secondary" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
    </>
  );
}
