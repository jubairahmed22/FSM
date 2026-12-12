import Link from 'next/link';
import { CalendarCheck, ChevronRight, CloudOff, MapPin } from 'lucide-react';
import type { FieldVisitSummary } from '@fsm/contracts';
import { instantToWallTime, type DisplayFormat } from '@fsm/domain';
import { EmptyState } from '@fsm/design-system';
import { PRIORITY_LABELS, VisitStatusBadge, formatWindow } from '../../app/jobs/status';

export function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The visit's day in the organization's zone; anything earlier counts as today (under way). */
export function dayOf(visit: FieldVisitSummary, today: string, timeZone: string) {
  const date = visit.startAt ? instantToWallTime(Date.parse(visit.startAt), timeZone).date : today;
  return date < today ? today : date;
}

/** Visits whose details are kept for offline use: today's (and under way) and tomorrow's. */
export function offlineVisitIds(visits: FieldVisitSummary[], today: string, timeZone: string) {
  const tomorrow = addDays(today, 1);
  return visits.filter((v) => dayOf(v, today, timeZone) <= tomorrow).map((v) => v.id);
}

/**
 * TEC-001: assigned visits grouped by day. Rendered by the Today page, and from the device's
 * saved copy by the offline page (TEC-007), where `hrefOf` points at the saved view and
 * visits without saved details are shown but cannot be opened.
 */
export function TodayList({
  visits,
  today,
  format,
  hrefOf = (v) => `/field/visits/${v.id}`,
  available,
}: {
  visits: FieldVisitSummary[];
  today: string;
  format: DisplayFormat;
  hrefOf?: (v: FieldVisitSummary) => string;
  /** Offline only: ids of visits that can be opened. */
  available?: Set<string>;
}) {
  const tz = format.timeZone;
  const groups = new Map<string, FieldVisitSummary[]>();
  for (const visit of visits) {
    const key = dayOf(visit, today, tz);
    groups.set(key, [...(groups.get(key) ?? []), visit]);
  }
  const heading = new Intl.DateTimeFormat(format.locale, {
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
      {!groups.has(today) && (
        <EmptyState icon={<CalendarCheck className="size-8" />} title="No visits today">
          Nothing is booked for you today.
          {visits.length > 0 ? ' Your next visits are below.' : ''}
        </EmptyState>
      )}
      {[...groups.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, list]) => (
          <section key={date} aria-labelledby={`day-${date}`} className="mb-6">
            <h2 id={`day-${date}`} className="mb-2 text-label font-semibold text-secondary">
              {label(date)}
            </h2>
            <ul className="flex flex-col gap-2">
              {list.map((v) => {
                const body = (
                  <>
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
                              format,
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
                  </>
                );
                const name = `${v.job.number} ${v.job.title}, ${v.customer.name}`;
                if (available && !available.has(v.id)) {
                  return (
                    <li
                      key={v.id}
                      aria-label={`${name}, not saved for offline use`}
                      className="flex items-center gap-3 rounded-md border border-border bg-surface p-3 opacity-70"
                    >
                      {body}
                      <span className="flex shrink-0 items-center gap-1 text-caption text-secondary">
                        <CloudOff aria-hidden="true" className="size-4" />
                        Not saved
                      </span>
                    </li>
                  );
                }
                const className =
                  'flex items-center gap-3 rounded-md border border-border bg-surface p-3 hover:border-brand';
                return (
                  <li key={v.id}>
                    {available ? (
                      // A full page load, so the service worker answers it without a connection.
                      <a href={hrefOf(v)} aria-label={name} className={className}>
                        {body}
                        <ChevronRight
                          aria-hidden="true"
                          className="size-5 shrink-0 text-secondary"
                        />
                      </a>
                    ) : (
                      <Link href={hrefOf(v)} aria-label={name} className={className}>
                        {body}
                        <ChevronRight
                          aria-hidden="true"
                          className="size-5 shrink-0 text-secondary"
                        />
                      </Link>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
    </>
  );
}
