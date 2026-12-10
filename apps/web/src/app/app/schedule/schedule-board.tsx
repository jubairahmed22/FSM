'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { CalendarOff, CalendarPlus, ChevronLeft, ChevronRight, UserPlus, X } from 'lucide-react';
import type {
  AvailabilityBlockDto,
  AvailabilityBlockResult,
  ConflictCheckResult,
  DispatchQueue,
  Job,
  Schedule,
  SchedulePerson,
  ScheduleVisit,
} from '@fsm/contracts';
import { instantToWallTime, wallTimeToInstant } from '@fsm/domain';
import { ConflictList } from '@/components/conflict-dialog';
import { useFeedback } from '@/components/feedback';
import { primaryButton, secondaryButton, textLink } from '@/components/ui';
import { sendJson } from '@/lib/client-api';
import { VisitStatusBadge } from '../jobs/status';

const inputClass = 'h-10 rounded-md border border-border-strong bg-surface px-3 text-body';
const dialogClass =
  'm-auto w-full max-w-lg rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40';
const UNASSIGNED = 'unassigned';

function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

type BookTarget =
  | { kind: 'visit'; visit: ScheduleVisit; day?: string; userId?: string }
  | { kind: 'job'; job: DispatchQueue['jobsWithoutVisits'][number] };

export function ScheduleBoard({
  organizationId,
  locale,
  timezone,
  today,
  view,
  date,
  days,
  person,
  schedule,
  queue,
  canManage,
  canAssign,
  canOverride,
}: {
  organizationId: string;
  locale: string;
  timezone: string;
  today: string;
  view: 'day' | 'week';
  date: string;
  days: string[];
  person: string;
  schedule: Schedule;
  queue: DispatchQueue;
  canManage: boolean;
  canAssign: boolean;
  canOverride: boolean;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [booking, setBooking] = useState<BookTarget | null>(null);
  const [timeOff, setTimeOff] = useState(false);
  const step = view === 'week' ? 7 : 1;
  const href = (extra: Record<string, string>) => {
    const params = new URLSearchParams({ view, date, ...(person ? { person } : {}), ...extra });
    return `/app/schedule?${params}`;
  };

  const dayLabel = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
  const longDay = new Intl.DateTimeFormat(locale, { dateStyle: 'full', timeZone: 'UTC' });
  const clock = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: timezone,
  });
  const span = (startAt: string, endAt: string) =>
    `${clock.format(new Date(startAt))}–${clock.format(new Date(endAt))}`;
  const localDay = (iso: string) => instantToWallTime(Date.parse(iso), timezone).date;
  /** Local days an interval touches; an end at midnight does not reach into the next day. */
  const touches = (startAt: string, endAt: string, day: string) =>
    localDay(startAt) <= day && localDay(new Date(Date.parse(endAt) - 1).toISOString()) >= day;

  const rows = useMemo(() => {
    const people: (SchedulePerson | null)[] = schedule.people.filter(
      (p) => !person || person === p.userId,
    );
    if (!person || person === UNASSIGNED) people.push(null);
    return people.filter((p) => p !== null || !person || person === UNASSIGNED);
  }, [schedule.people, person]);

  async function cancelBlock(block: AvailabilityBlockDto) {
    const result = await sendJson<AvailabilityBlockDto>(
      `/api/v1/availability-blocks/${block.id}/cancel`,
      { version: block.version },
      { organizationId },
    );
    toast(
      result.ok ? `${block.title} cancelled.` : (result.problem.detail ?? 'Not cancelled.'),
      result.ok ? 'success' : 'error',
    );
    router.refresh();
  }

  const title =
    view === 'week'
      ? `Week of ${longDay.format(new Date(`${days[0]}T00:00:00Z`))}`
      : longDay.format(new Date(`${days[0]}T00:00:00Z`));

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_20rem]">
      <div className="grid min-w-0 content-start gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <nav aria-label="Schedule dates" className="flex items-center gap-1">
            <Link
              href={href({ date: addDays(days[0]!, -step) })}
              className={secondaryButton}
              aria-label={view === 'week' ? 'Previous week' : 'Previous day'}
            >
              <ChevronLeft aria-hidden="true" className="size-4" />
            </Link>
            <Link href={href({ date: today })} className={secondaryButton}>
              Today
            </Link>
            <Link
              href={href({ date: addDays(days[0]!, step) })}
              className={secondaryButton}
              aria-label={view === 'week' ? 'Next week' : 'Next day'}
            >
              <ChevronRight aria-hidden="true" className="size-4" />
            </Link>
          </nav>
          <h2 className="text-title-sm font-semibold" aria-live="polite">
            {title}
          </h2>
          <div role="group" aria-label="View" className="ml-auto flex gap-1">
            <Link
              href={href({ view: 'day' })}
              aria-current={view === 'day' ? 'page' : undefined}
              className={`${secondaryButton} ${view === 'day' ? 'bg-surface-muted font-semibold' : ''}`}
            >
              Day
            </Link>
            <Link
              href={href({ view: 'week' })}
              aria-current={view === 'week' ? 'page' : undefined}
              className={`${secondaryButton} ${view === 'week' ? 'bg-surface-muted font-semibold' : ''}`}
            >
              Week
            </Link>
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <form action="/app/schedule" className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="view" value={view} />
            <input type="hidden" name="date" value={date} />
            <label className="grid gap-1 text-label font-medium">
              Technician
              <select name="person" defaultValue={person} className={inputClass}>
                <option value="">Everyone</option>
                {schedule.people.map((p) => (
                  <option key={p.userId} value={p.userId}>
                    {p.name}
                  </option>
                ))}
                <option value={UNASSIGNED}>Unassigned visits</option>
              </select>
            </label>
            <button type="submit" className={secondaryButton}>
              Show
            </button>
          </form>
          {canManage ? (
            <button
              type="button"
              onClick={() => setTimeOff(true)}
              className={`${secondaryButton} ml-auto`}
            >
              <CalendarOff aria-hidden="true" className="size-4" />
              Add time off or block
            </button>
          ) : null}
        </div>

        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[48rem] table-fixed border-collapse text-left">
            <caption className="sr-only">
              Schedule, {title}. Rows are technicians, columns are days.
            </caption>
            <thead className="bg-surface-muted">
              <tr>
                <th scope="col" className="w-44 px-3 py-2 text-label font-semibold">
                  Technician
                </th>
                {days.map((d) => (
                  <th
                    key={d}
                    scope="col"
                    className={`px-2 py-2 text-label font-semibold ${d === today ? 'text-brand' : ''}`}
                  >
                    <span aria-hidden="true">{dayLabel.format(new Date(`${d}T00:00:00Z`))}</span>
                    <span className="sr-only">
                      {longDay.format(new Date(`${d}T00:00:00Z`))}
                      {d === today ? ' (today)' : ''}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => {
                const name = p?.name ?? 'Unassigned';
                return (
                  <tr key={p?.userId ?? UNASSIGNED} className="border-t border-border align-top">
                    <th scope="row" className="px-3 py-2 text-label font-semibold">
                      {name}
                      {p?.jobTitle ? (
                        <span className="block font-normal text-secondary">{p.jobTitle}</span>
                      ) : null}
                      {p === null ? (
                        <span className="block font-normal text-secondary">
                          Booked, nobody assigned
                        </span>
                      ) : null}
                    </th>
                    {days.map((d) => {
                      const weekday = (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;
                      const hours = p?.workingHours[weekday];
                      const off = p !== null && !hours?.open;
                      const visits = schedule.visits.filter(
                        (v) =>
                          v.startAt &&
                          v.endAt &&
                          touches(v.startAt, v.endAt, d) &&
                          (p === null
                            ? v.assignments.length === 0 && v.status !== 'cancelled'
                            : v.assignments.some((a) => a.userId === p.userId)),
                      );
                      const blocks =
                        p === null
                          ? []
                          : schedule.blocks.filter(
                              (b) => b.user.id === p.userId && touches(b.startAt, b.endAt, d),
                            );
                      return (
                        <td
                          key={d}
                          data-testid="schedule-cell"
                          aria-label={`${name}, ${longDay.format(new Date(`${d}T00:00:00Z`))}`}
                          className={`px-1.5 py-1.5 ${off ? 'bg-surface-muted' : ''}`}
                        >
                          {p && hours?.open ? (
                            <span className="block px-1 text-caption text-secondary">
                              {hours.start}–{hours.end}
                            </span>
                          ) : off ? (
                            <span className="block px-1 text-caption text-secondary">
                              Not working
                            </span>
                          ) : null}
                          <ul className="grid gap-1">
                            {blocks.map((b) => (
                              <li
                                key={b.id}
                                data-testid="schedule-block"
                                className="flex items-start justify-between gap-1 rounded-md border border-dashed border-border-strong bg-surface-muted px-2 py-1 text-caption"
                              >
                                <span>
                                  <span className="font-semibold">
                                    {b.kind === 'time_off' ? 'Time off' : 'Blocked'}:
                                  </span>{' '}
                                  {b.title}
                                  <span className="block text-secondary">
                                    {span(b.startAt, b.endAt)}
                                  </span>
                                </span>
                                {canManage ? (
                                  <button
                                    type="button"
                                    onClick={() => void cancelBlock(b)}
                                    aria-label={`Cancel ${b.kind === 'time_off' ? 'time off' : 'block'} ${b.title} for ${b.user.name}`}
                                    className="inline-flex size-6 shrink-0 items-center justify-center rounded hover:bg-surface"
                                  >
                                    <X aria-hidden="true" className="size-3.5" />
                                  </button>
                                ) : null}
                              </li>
                            ))}
                            {visits.map((v) => (
                              <li
                                key={v.id}
                                data-testid="schedule-visit"
                                className={`grid gap-0.5 rounded-md border px-2 py-1 text-caption ${
                                  v.status === 'cancelled'
                                    ? 'border-border text-secondary line-through'
                                    : 'border-brand/40 bg-brand/5'
                                }`}
                              >
                                <span className="font-semibold">{span(v.startAt!, v.endAt!)}</span>
                                <Link href={`/app/jobs/${v.job.id}`} className="underline">
                                  {v.job.number} {v.job.title}
                                </Link>
                                <span className="text-secondary">{v.customer.name}</span>
                                {v.status !== 'scheduled' ? (
                                  <span className="no-underline">
                                    <VisitStatusBadge status={v.status} />
                                  </span>
                                ) : null}
                                {canManage && v.status === 'scheduled' ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setBooking({
                                        kind: 'visit',
                                        visit: v,
                                        day: d,
                                        userId: p?.userId,
                                      })
                                    }
                                    className="justify-self-start text-brand underline"
                                  >
                                    Move<span className="sr-only"> {v.job.number}</span>
                                  </button>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <DispatchQueuePanel
        queue={queue}
        locale={locale}
        span={span}
        canManage={canManage}
        canAssign={canAssign}
        onBook={setBooking}
      />

      {booking ? (
        <BookDialog
          key={booking.kind === 'job' ? booking.job.id : booking.visit.id}
          target={booking}
          organizationId={organizationId}
          timezone={timezone}
          defaultDay={booking.kind === 'visit' && booking.day ? booking.day : days[0]!}
          people={schedule.people}
          canAssign={canAssign}
          canOverride={canOverride}
          onClose={(saved) => {
            setBooking(null);
            if (saved) {
              toast(saved);
              router.refresh();
            }
          }}
        />
      ) : null}
      {timeOff ? (
        <TimeOffDialog
          organizationId={organizationId}
          timezone={timezone}
          defaultDay={days[0]!}
          people={schedule.people}
          onClose={(saved) => {
            setTimeOff(false);
            if (saved) {
              toast(saved);
              router.refresh();
            }
          }}
        />
      ) : null}
    </div>
  );
}

function DispatchQueuePanel({
  queue,
  span,
  canManage,
  canAssign,
  onBook,
}: {
  queue: DispatchQueue;
  locale: string;
  span: (startAt: string, endAt: string) => string;
  canManage: boolean;
  canAssign: boolean;
  onBook: (target: BookTarget) => void;
}) {
  const dateOf = (iso: string) =>
    new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(iso));
  const section = (
    id: string,
    title: string,
    count: number,
    empty: string,
    items: React.ReactNode[],
  ) => (
    <section aria-labelledby={id} className="grid gap-2">
      <h3 id={id} className="text-label font-semibold">
        {title} <span className="text-secondary">({count})</span>
      </h3>
      {items.length === 0 ? (
        <p className="text-caption text-secondary">{empty}</p>
      ) : (
        <ul className="grid gap-2">{items}</ul>
      )}
      {count > items.length ? (
        <p className="text-caption text-secondary">Showing the first {items.length}.</p>
      ) : null}
    </section>
  );
  const item = (v: ScheduleVisit, action: React.ReactNode) => (
    <li
      key={v.id}
      data-testid="queue-item"
      className="grid gap-1 rounded-md border border-border bg-surface p-2 text-caption"
    >
      <Link href={`/app/jobs/${v.job.id}`} className="font-semibold underline">
        {v.job.number} {v.job.title}
      </Link>
      <span className="text-secondary">
        {v.customer.name}
        {v.job.priority === 'urgent' || v.job.priority === 'high'
          ? ` · ${v.job.priority === 'urgent' ? 'Urgent' : 'High priority'}`
          : ''}
      </span>
      {v.startAt && v.endAt ? (
        <span>
          {dateOf(v.startAt)}, {span(v.startAt, v.endAt)}
        </span>
      ) : null}
      {action}
    </li>
  );

  return (
    <aside aria-labelledby="queue-heading" className="grid content-start gap-5">
      <h2 id="queue-heading" className="text-title-sm font-semibold">
        Needs attention
      </h2>
      {section(
        'queue-unscheduled',
        'Unscheduled visits',
        queue.counts.unscheduled,
        'Every visit has a time.',
        queue.unscheduled.map((v) =>
          item(
            v,
            canManage ? (
              <button
                type="button"
                onClick={() => onBook({ kind: 'visit', visit: v })}
                className={`${secondaryButton} justify-self-start`}
              >
                <CalendarPlus aria-hidden="true" className="size-4" />
                Book<span className="sr-only"> {v.job.number}</span>
              </button>
            ) : null,
          ),
        ),
      )}
      {section(
        'queue-unassigned',
        'Booked but unassigned',
        queue.counts.unassigned,
        'Every booked visit has a technician.',
        queue.unassigned.map((v) =>
          item(
            v,
            canAssign ? (
              <button
                type="button"
                onClick={() => onBook({ kind: 'visit', visit: v })}
                className={`${secondaryButton} justify-self-start`}
              >
                <UserPlus aria-hidden="true" className="size-4" />
                Assign<span className="sr-only"> {v.job.number}</span>
              </button>
            ) : null,
          ),
        ),
      )}
      {section(
        'queue-overdue',
        'Overdue',
        queue.counts.overdue,
        'Nothing is overdue.',
        queue.overdue.map((v) => item(v, null)),
      )}
      {section(
        'queue-jobs',
        'Jobs with no visit',
        queue.counts.jobsWithoutVisits,
        'Every open job has a visit.',
        queue.jobsWithoutVisits.map((j) => (
          <li
            key={j.id}
            data-testid="queue-item"
            className="grid gap-1 rounded-md border border-border bg-surface p-2 text-caption"
          >
            <Link href={`/app/jobs/${j.id}`} className="font-semibold underline">
              {j.number} {j.title}
            </Link>
            <span className="text-secondary">{j.customer.name}</span>
            {canManage ? (
              <button
                type="button"
                onClick={() => onBook({ kind: 'job', job: j })}
                className={`${secondaryButton} justify-self-start`}
              >
                <CalendarPlus aria-hidden="true" className="size-4" />
                Book<span className="sr-only"> {j.number}</span>
              </button>
            ) : null}
          </li>
        )),
      )}
      <p className="text-caption text-secondary">
        See{' '}
        <Link href="/app/jobs" className={textLink}>
          all jobs
        </Link>{' '}
        for completed and cancelled work.
      </p>
    </aside>
  );
}

function useModal() {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return ref;
}

/**
 * Book, move or staff a visit. Conflicts are checked as the dispatcher types, so they are
 * visible before confirming (SCH-003); blocking ones need a reason and the override
 * permission, and the server checks again on save.
 */
function BookDialog({
  target,
  organizationId,
  timezone,
  defaultDay,
  people,
  canAssign,
  canOverride,
  onClose,
}: {
  target: BookTarget;
  organizationId: string;
  timezone: string;
  defaultDay: string;
  people: SchedulePerson[];
  canAssign: boolean;
  canOverride: boolean;
  onClose: (saved?: string) => void;
}) {
  const ref = useModal();
  const visit = target.kind === 'visit' ? target.visit : null;
  const job =
    target.kind === 'visit'
      ? target.visit.job
      : { ...target.job, expectedDurationMinutes: target.job.expectedDurationMinutes };
  const startWall = visit?.startAt ? instantToWallTime(Date.parse(visit.startAt), timezone) : null;
  const endWall = visit?.endAt ? instantToWallTime(Date.parse(visit.endAt), timezone) : null;
  const minutes = Math.min(job.expectedDurationMinutes ?? 120, 10 * 60);
  const defaultEnd = `${String(Math.floor((9 * 60 + minutes) / 60) % 24).padStart(2, '0')}:${String((9 * 60 + minutes) % 60).padStart(2, '0')}`;
  const [day, setDay] = useState(startWall?.date ?? defaultDay);
  const [start, setStart] = useState(startWall?.time ?? '09:00');
  const [end, setEnd] = useState(endWall?.time ?? defaultEnd);
  const current = useMemo(() => new Set(visit?.assignments.map((a) => a.userId)), [visit]);
  const [chosen, setChosen] = useState<string[]>(() =>
    target.kind === 'visit' && target.userId && current.size === 0 ? [target.userId] : [],
  );
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [recheck, setRecheck] = useState(0);
  const [preview, setPreview] = useState<{ key: string; result: ConflictCheckResult } | null>(null);

  const startAt = day ? wallTimeToInstant(day, start, timezone) : null;
  const endAt = day ? wallTimeToInstant(day, end, timezone) : null;
  const validWindow = startAt !== null && endAt !== null && endAt > startAt;
  const everyone = [...new Set([...current, ...chosen])];
  const key = validWindow ? `${startAt}-${endAt}-${everyone.sort().join(',')}-${recheck}` : '';

  useEffect(() => {
    if (!key || everyone.length === 0) return;
    let live = true;
    void sendJson<ConflictCheckResult>(
      '/api/v1/schedule/conflicts',
      {
        startAt: new Date(startAt!).toISOString(),
        endAt: new Date(endAt!).toISOString(),
        userIds: everyone,
        visitId: visit?.id ?? null,
      },
      { organizationId },
    ).then((r) => {
      if (live && r.ok) setPreview({ key, result: r.data });
    });
    return () => {
      live = false;
    };
    // `everyone`, `startAt` and `endAt` are captured by `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, organizationId, visit?.id]);

  const shown = preview && preview.key === key && everyone.length > 0 ? preview.result : null;
  const blocking = shown?.blocking ?? false;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!validWindow) {
      setError('Choose a date, and an end time after the start time.');
      return;
    }
    if (blocking && !reason.trim()) {
      setError(
        canOverride
          ? 'Give a reason for booking over the conflict, or change the time or technicians.'
          : 'Change the time or technicians: booking over a conflict needs permission.',
      );
      return;
    }
    setError(null);
    setPending(true);
    const override = blocking && reason.trim() ? { reason: reason.trim() } : undefined;
    const window = {
      startAt: new Date(startAt!).toISOString(),
      endAt: new Date(endAt!).toISOString(),
    };
    const steps: (() => Promise<Awaited<ReturnType<typeof sendJson<Job>>>>)[] = [];
    if (target.kind === 'job') {
      steps.push(() =>
        sendJson<Job>(
          `/api/v1/jobs/${target.job.id}/visits`,
          { ...window, timezone, assigneeIds: chosen, override },
          { organizationId },
        ),
      );
    } else {
      const moved = window.startAt !== visit!.startAt || window.endAt !== visit!.endAt;
      if (moved) {
        steps.push(() =>
          sendJson<Job>(
            `/api/v1/visits/${visit!.id}`,
            { version: visit!.version, ...window, override },
            { method: 'PATCH', organizationId },
          ),
        );
      }
      for (const userId of chosen.filter((id) => !current.has(id))) {
        steps.push(() =>
          sendJson<Job>(
            `/api/v1/visits/${visit!.id}/assignments`,
            { userId, override },
            { organizationId },
          ),
        );
      }
    }
    for (const [i, run] of steps.entries()) {
      const result = await run();
      if (!result.ok) {
        setPending(false);
        setError(
          (i > 0 ? 'Partly saved. ' : '') +
            (result.problem.detail ?? result.problem.errors?.[0]?.message ?? 'Not saved.'),
        );
        if (result.problem.code === 'schedule_conflict') setRecheck((n) => n + 1);
        return;
      }
    }
    setPending(false);
    onClose(target.kind === 'job' ? 'Visit booked.' : steps.length ? 'Visit saved.' : undefined);
  }

  const heading =
    target.kind === 'job'
      ? `Book ${job.number}`
      : visit!.startAt
        ? `Move or staff ${job.number}`
        : `Book ${job.number}`;

  return (
    <dialog
      ref={ref}
      aria-labelledby="book-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className={dialogClass}
    >
      <form onSubmit={submit} className="grid gap-4">
        <div>
          <h2 id="book-dialog-title" className="text-title-sm font-semibold">
            {heading}
          </h2>
          <p className="text-label text-secondary">
            {job.title}
            {target.kind === 'visit' ? ` · ${target.visit.customer.name}` : ''}
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="grid gap-1 text-label font-medium">
            Date
            <input
              type="date"
              required
              value={day}
              onChange={(e) => setDay(e.target.value)}
              className={inputClass}
            />
          </label>
          <label className="grid gap-1 text-label font-medium">
            Start
            <input
              type="time"
              required
              value={start}
              onChange={(e) => setStart(e.target.value)}
              className={inputClass}
            />
          </label>
          <label className="grid gap-1 text-label font-medium">
            End
            <input
              type="time"
              required
              value={end}
              onChange={(e) => setEnd(e.target.value)}
              className={inputClass}
            />
          </label>
        </div>
        <p className="text-caption text-secondary">Times are in {timezone.replace(/_/g, ' ')}.</p>
        {canAssign ? (
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-label font-medium">Technicians</legend>
            {people.map((p) => (
              <label key={p.userId} className="flex items-center gap-2 text-body">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={current.has(p.userId) || chosen.includes(p.userId)}
                  disabled={current.has(p.userId)}
                  onChange={(e) =>
                    setChosen((c) =>
                      e.target.checked ? [...c, p.userId] : c.filter((id) => id !== p.userId),
                    )
                  }
                />
                {p.name}
                <span className="text-secondary">
                  · {p.jobTitle || p.role}
                  {current.has(p.userId) ? ' (assigned)' : ''}
                </span>
              </label>
            ))}
          </fieldset>
        ) : null}
        <section aria-live="polite" aria-label="Availability" className="grid gap-2">
          {everyone.length === 0 ? null : !validWindow ? null : !shown ? (
            <p className="text-caption text-secondary">Checking availability…</p>
          ) : shown.people.every((p) => p.conflicts.length === 0) ? (
            <p className="text-label font-medium text-success">
              Everyone is free and within working hours.
            </p>
          ) : (
            <ConflictList people={shown.people} />
          )}
        </section>
        {blocking && canOverride ? (
          <label className="grid gap-1 text-label font-medium">
            Reason for booking anyway
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={2}
              maxLength={500}
              className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body font-normal"
            />
            <span className="text-caption font-normal text-secondary">
              The reason and the conflicts are recorded in the audit log.
            </span>
          </label>
        ) : null}
        {error ? (
          <p role="alert" className="text-label font-medium text-danger">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => onClose()} className={secondaryButton}>
            Cancel
          </button>
          <button
            type="submit"
            disabled={pending || (blocking && !canOverride)}
            className={primaryButton}
          >
            {blocking ? 'Book anyway' : target.kind === 'job' ? 'Book visit' : 'Save'}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** SCH-005: time off or a manual block for one person; clashing visits are reported. */
function TimeOffDialog({
  organizationId,
  timezone,
  defaultDay,
  people,
  onClose,
}: {
  organizationId: string;
  timezone: string;
  defaultDay: string;
  people: SchedulePerson[];
  onClose: (saved?: string) => void;
}) {
  const ref = useModal();
  const [allDay, setAllDay] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const text = (k: string) => String(data.get(k) ?? '').trim();
    const from = text('from');
    const to = text('to') || from;
    const startAt = wallTimeToInstant(from, allDay ? '00:00' : text('startTime'), timezone);
    const endAt = allDay
      ? wallTimeToInstant(addDays(to, 1), '00:00', timezone)
      : wallTimeToInstant(to, text('endTime'), timezone);
    if (startAt === null || endAt === null || endAt <= startAt) {
      setError('The end must be after the start.');
      return;
    }
    setError(null);
    setPending(true);
    const result = await sendJson<AvailabilityBlockResult>(
      '/api/v1/availability-blocks',
      {
        userId: text('userId'),
        kind: text('kind'),
        title: text('title'),
        startAt: new Date(startAt).toISOString(),
        endAt: new Date(endAt).toISOString(),
        timezone,
      },
      { organizationId },
    );
    setPending(false);
    if (!result.ok) {
      setError(result.problem.errors?.[0]?.message ?? result.problem.detail ?? 'Not saved.');
      return;
    }
    const clashes = result.data.clashingVisits;
    onClose(
      clashes.length === 0
        ? `${result.data.block.kind === 'time_off' ? 'Time off' : 'Block'} added.`
        : `Added. It clashes with ${clashes.length} booked ${clashes.length === 1 ? 'visit' : 'visits'} (${clashes.map((v) => v.job.number).join(', ')}); move or reassign them.`,
    );
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="time-off-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className={dialogClass}
    >
      <form onSubmit={submit} className="grid gap-4">
        <h2 id="time-off-title" className="text-title-sm font-semibold">
          Add time off or block
        </h2>
        <label className="grid gap-1 text-label font-medium">
          Team member
          <select name="userId" required className={inputClass}>
            {people.map((p) => (
              <option key={p.userId} value={p.userId}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="flex flex-wrap gap-4">
          <legend className="mb-1 text-label font-medium">Kind</legend>
          <label className="flex items-center gap-2 text-body">
            <input type="radio" name="kind" value="time_off" defaultChecked className="size-4" />
            Time off
          </label>
          <label className="flex items-center gap-2 text-body">
            <input type="radio" name="kind" value="block" className="size-4" />
            Schedule block
          </label>
        </fieldset>
        <label className="grid gap-1 text-label font-medium">
          Title
          <input
            name="title"
            required
            maxLength={120}
            placeholder="e.g. Holiday, Training, Van service"
            className={inputClass}
          />
        </label>
        <label className="flex items-center gap-2 text-body">
          <input
            type="checkbox"
            checked={allDay}
            onChange={(e) => setAllDay(e.target.checked)}
            className="size-4"
          />
          All day
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-label font-medium">
            From
            <input
              type="date"
              name="from"
              required
              defaultValue={defaultDay}
              className={inputClass}
            />
          </label>
          {allDay ? null : (
            <label className="grid gap-1 text-label font-medium">
              Start time
              <input
                type="time"
                name="startTime"
                required
                defaultValue="09:00"
                className={inputClass}
              />
            </label>
          )}
          <label className="grid gap-1 text-label font-medium">
            {allDay ? 'To (inclusive)' : 'Until'}
            <input type="date" name="to" defaultValue={defaultDay} className={inputClass} />
          </label>
          {allDay ? null : (
            <label className="grid gap-1 text-label font-medium">
              End time
              <input
                type="time"
                name="endTime"
                required
                defaultValue="17:00"
                className={inputClass}
              />
            </label>
          )}
        </div>
        {error ? (
          <p role="alert" className="text-label font-medium text-danger">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => onClose()} className={secondaryButton}>
            Cancel
          </button>
          <button type="submit" disabled={pending} className={primaryButton}>
            Add
          </button>
        </div>
      </form>
    </dialog>
  );
}
