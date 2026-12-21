import type { Metadata } from 'next';
import Link from 'next/link';
import { Briefcase, ChevronRight, MapPin } from 'lucide-react';
import type { FieldVisitSummary } from '@fsm/contracts';
import { EmptyState } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { displayFormatOf } from '@/lib/format';
import { PRIORITY_LABELS, VisitStatusBadge, formatWindow } from '../../app/jobs/status';

export const metadata: Metadata = { title: 'Jobs' };

const DAY = 86_400_000;
const AHEAD_DAYS = 30;
const BACK_DAYS = 14;

/** The current time; evaluated per request. */
function nowMs() {
  return Date.now();
}

interface JobGroup {
  job: FieldVisitSummary['job'];
  customer: string;
  location: string;
  /** The visit that opens: the next (or current) one ahead, the latest one behind. */
  open: FieldVisitSummary;
  visits: number;
}

/** One card per job, in the order its opening visit comes. */
function byJob(visits: FieldVisitSummary[], pick: 'first' | 'last'): JobGroup[] {
  const groups = new Map<string, JobGroup>();
  for (const v of visits) {
    const g = groups.get(v.job.id);
    if (!g) {
      groups.set(v.job.id, {
        job: v.job,
        customer: v.customer.name,
        location: v.location.label,
        open: v,
        visits: 1,
      });
    } else {
      g.visits += 1;
      if (pick === 'last') g.open = v;
    }
  }
  const list = [...groups.values()];
  return pick === 'last' ? list.reverse() : list;
}

/**
 * PRD 14.1 Jobs tab: the technician's jobs, beyond the week on Today. Coming up (next 30 days and
 * anything under way) and finished in the last two weeks, one card per job, opening its visit.
 */
export default async function FieldJobsPage() {
  const me = await requireMe('/field/jobs');
  const organization = await requireActiveOrganization(me);
  const format = displayFormatOf(organization);
  const now = nowMs();
  const iso = (t: number) => new Date(t).toISOString();
  const [ahead, behind] = await Promise.all([
    apiGet<{ data: FieldVisitSummary[] }>(
      `/field/visits?${new URLSearchParams({ from: iso(now), to: iso(now + AHEAD_DAYS * DAY) })}`,
      organization.id,
    ),
    apiGet<{ data: FieldVisitSummary[] }>(
      `/field/visits?${new URLSearchParams({ from: iso(now - BACK_DAYS * DAY), to: iso(now) })}`,
      organization.id,
    ),
  ]);

  if (!ahead.body || !behind.body) {
    return (
      <>
        <h1 className="mb-4 text-title font-semibold">Jobs</h1>
        <p role="alert" className="text-body text-danger">
          Your jobs could not be loaded. Check your connection and reload.
        </p>
      </>
    );
  }

  const upcoming = byJob(
    ahead.body.data.filter((v) => v.status !== 'cancelled' && v.status !== 'completed'),
    'first',
  );
  const finished = byJob(
    behind.body.data.filter((v) => v.status === 'completed'),
    'last',
  ).filter((g) => !upcoming.some((u) => u.job.id === g.job.id));

  const card = (g: JobGroup, label: string) => {
    const v = g.open;
    return (
      <li key={g.job.id}>
        <Link
          href={`/field/visits/${v.id}`}
          aria-label={`${g.job.number} ${g.job.title}, ${g.customer}`}
          className="flex items-center gap-3 rounded-md border border-border bg-surface p-3 hover:border-brand"
        >
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-caption text-secondary">{g.job.number}</span>
              <VisitStatusBadge status={v.status} />
              {g.job.priority === 'high' || g.job.priority === 'urgent' ? (
                <span className="text-caption font-medium text-danger">
                  {PRIORITY_LABELS[g.job.priority]} priority
                </span>
              ) : null}
            </div>
            <p className="truncate text-body font-medium">{g.job.title}</p>
            <p className="text-caption text-secondary">
              {label}{' '}
              {v.startAt && v.endAt
                ? formatWindow(
                    format,
                    { startAt: v.startAt, endAt: v.endAt, timezone: v.timezone },
                    v.timezone !== format.timeZone,
                  )
                : 'not booked yet'}
              {g.visits > 1 ? ` · ${g.visits} visits` : ''}
            </p>
            <p className="flex items-center gap-1 truncate text-caption text-secondary">
              <MapPin aria-hidden="true" className="size-3.5 shrink-0" />
              {g.customer} · {g.location}
            </p>
          </div>
          <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-secondary" />
        </Link>
      </li>
    );
  };

  return (
    <>
      <h1 className="mb-4 text-title font-semibold">Jobs</h1>
      {upcoming.length === 0 && finished.length === 0 ? (
        <EmptyState icon={<Briefcase className="size-8" />} title="No jobs for you yet">
          Jobs appear here when the office puts you on a visit.
        </EmptyState>
      ) : null}
      {upcoming.length > 0 ? (
        <section aria-labelledby="coming-up" className="mb-6">
          <h2 id="coming-up" className="mb-2 text-label font-semibold text-secondary">
            Coming up
          </h2>
          <ul className="flex flex-col gap-2">{upcoming.map((g) => card(g, 'Next visit:'))}</ul>
        </section>
      ) : null}
      {finished.length > 0 ? (
        <section aria-labelledby="finished">
          <h2 id="finished" className="mb-2 text-label font-semibold text-secondary">
            Finished in the last two weeks
          </h2>
          <ul className="flex flex-col gap-2">{finished.map((g) => card(g, 'Last visit:'))}</ul>
        </section>
      ) : null}
    </>
  );
}
