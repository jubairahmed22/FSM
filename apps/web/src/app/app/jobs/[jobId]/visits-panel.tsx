'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CalendarPlus, Repeat, Sparkles, UserPlus, X } from 'lucide-react';
import type { Assignee, Job, PersonConflicts, Visit } from '@fsm/contracts';
import {
  checkVisitAction,
  instantToWallTime,
  isJobEditable,
  isVisitAssignable,
  wallTimeToInstant,
} from '@fsm/domain';
import { ConflictDialog } from '@/components/conflict-dialog';
import { useFeedback } from '@/components/feedback';
import { useDisplayFormat } from '@/components/display-format';
import { ReasonDialog } from '@/components/reason-dialog';
import { primaryButton, secondaryButton } from '@/components/ui';
import { sendJson } from '@/lib/client-api';
import { formatWindow, VisitStatusBadge } from '../status';
import { CreateSeriesDialog, SeriesList } from './visit-series';
import { SuggestionsDialog } from './suggestions-dialog';
import { TimeEntries } from './time-entries';

const inputClass = 'h-10 rounded-md border border-border-strong bg-surface px-3 text-body';
const timeZones = Intl.supportedValuesOf('timeZone');

/** Today's date in a zone; outside render so the lint rule on impure render holds. */
function todayIn(timeZone: string) {
  return instantToWallTime(Date.now(), timeZone).date;
}

/**
 * JOB-003: a job's visits, each with its own window and technicians. Times are entered in the
 * visit's time zone and sent as UTC instants.
 */
export function VisitsPanel({
  organizationId,
  organizationTimezone,
  job,
  canSchedule,
  canAssign,
  canOverride,
  canEditTime = false,
  assignees,
}: {
  organizationId: string;
  organizationTimezone: string;
  job: Job;
  canSchedule: boolean;
  canAssign: boolean;
  /** `schedule.override_conflict`: may book over conflicts with a reason (SCH-003). */
  canOverride: boolean;
  /** `job.update`: may correct technicians' time entries (TEC-004). */
  canEditTime?: boolean;
  assignees: Assignee[];
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [editing, setEditing] = useState<Visit | 'new' | null>(null);
  const [repeating, setRepeating] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<Visit | null>(null);
  const [busy, setBusy] = useState(false);
  const open = isJobEditable(job.status);

  const [conflict, setConflict] = useState<{
    people: PersonConflicts[];
    retry: (reason: string) => Promise<boolean>;
    resolve: (ok: boolean) => void;
  } | null>(null);

  async function call(
    path: string,
    body: unknown,
    method = 'POST',
    done = 'Visit updated.',
  ): Promise<boolean> {
    setBusy(true);
    const result = await sendJson<Job>(path, body, { method, organizationId });
    setBusy(false);
    if (result.ok) {
      toast(done);
      router.refresh();
      return true;
    }
    const conflicts = (result.problem as { conflicts?: PersonConflicts[] }).conflicts;
    if (result.problem.code === 'schedule_conflict' && conflicts) {
      // Resolves when the dispatcher books anyway or goes back.
      return new Promise<boolean>((resolve) =>
        setConflict({
          people: conflicts,
          resolve,
          retry: (reason) =>
            call(path, { ...(body as object), override: { reason } }, method, done),
        }),
      );
    }
    toast(result.problem.detail ?? result.problem.errors?.[0]?.message ?? 'Not saved.', 'error');
    if (result.status === 409) router.refresh();
    return false;
  }

  return (
    <section aria-labelledby="visits-heading" className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="visits-heading" className="text-title-sm font-semibold">
          Visits
        </h2>
        {open && canSchedule ? (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setRepeating(todayIn(organizationTimezone))}
              className={secondaryButton}
            >
              <Repeat aria-hidden="true" className="size-4" />
              Repeat visits
            </button>
            <button type="button" onClick={() => setEditing('new')} className={secondaryButton}>
              <CalendarPlus aria-hidden="true" className="size-4" />
              Add visit
            </button>
          </div>
        ) : null}
      </div>
      <SeriesList
        series={job.visitSeries}
        canSchedule={open && canSchedule}
        busy={busy}
        call={call}
      />
      {job.visits.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border-strong px-4 py-6 text-center text-body text-secondary">
          No visits yet.{' '}
          {open && canSchedule ? 'Add a visit to book the work.' : 'A dispatcher books visits.'}
        </p>
      ) : (
        <ul className="grid gap-3">
          {job.visits.map((v, i) => (
            <VisitCard
              key={v.id}
              organizationId={organizationId}
              index={i + 1}
              visit={v}
              organizationTimezone={organizationTimezone}
              canSchedule={open && canSchedule}
              canAssign={open && canAssign && isVisitAssignable(v.status)}
              canEditTime={canEditTime}
              assignees={assignees}
              busy={busy}
              onEdit={() => setEditing(v)}
              onUnschedule={() =>
                void call(
                  `/api/v1/visits/${v.id}`,
                  { version: v.version, startAt: null, endAt: null },
                  'PATCH',
                  'Visit moved to unscheduled.',
                )
              }
              onCancel={() => setCancelling(v)}
              onAssign={(userId) =>
                call(
                  `/api/v1/visits/${v.id}/assignments`,
                  { userId },
                  'POST',
                  'Technician assigned.',
                )
              }
              onUnassign={(userId) =>
                void call(
                  `/api/v1/visits/${v.id}/assignments/${userId}/remove`,
                  undefined,
                  'POST',
                  'Technician removed.',
                )
              }
            />
          ))}
        </ul>
      )}
      {editing ? (
        <VisitDialog
          visit={editing === 'new' ? null : editing}
          organizationTimezone={organizationTimezone}
          expectedMinutes={job.expectedDurationMinutes}
          assignees={canAssign && editing === 'new' ? assignees : []}
          onCancel={() => setEditing(null)}
          onSubmit={async (body) => {
            const ok =
              editing === 'new'
                ? await call(`/api/v1/jobs/${job.id}/visits`, body, 'POST', 'Visit added.')
                : await call(
                    `/api/v1/visits/${editing.id}`,
                    { ...body, version: editing.version },
                    'PATCH',
                    'Visit saved.',
                  );
            if (ok) setEditing(null);
          }}
        />
      ) : null}
      {repeating ? (
        <CreateSeriesDialog
          organizationTimezone={organizationTimezone}
          today={repeating}
          expectedMinutes={job.expectedDurationMinutes}
          assignees={canAssign ? assignees : []}
          onCancel={() => setRepeating(null)}
          onSubmit={async (body) => {
            const ok = await call(
              `/api/v1/jobs/${job.id}/visit-series`,
              body,
              'POST',
              'Recurring visits booked.',
            );
            if (ok) setRepeating(null);
          }}
        />
      ) : null}
      {conflict ? (
        <ConflictDialog
          people={conflict.people}
          canOverride={canOverride}
          onCancel={() => {
            conflict.resolve(false);
            setConflict(null);
          }}
          onOverride={async (reason) => {
            const ok = await conflict.retry(reason);
            if (ok) {
              conflict.resolve(true);
              setConflict(null);
            }
          }}
        />
      ) : null}
      {cancelling ? (
        <ReasonDialog
          title="Cancel visit"
          hint="The visit stays in the job's history."
          confirmLabel="Cancel visit"
          onCancel={() => setCancelling(null)}
          onSubmit={(reason) =>
            void call(
              `/api/v1/visits/${cancelling.id}/cancel`,
              { version: cancelling.version, reason },
              'POST',
              'Visit cancelled.',
            ).then(() => setCancelling(null))
          }
        />
      ) : null}
    </section>
  );
}

function VisitCard({
  organizationId,
  index,
  visit: v,
  organizationTimezone,
  canSchedule,
  canAssign,
  assignees,
  canEditTime,
  busy,
  onEdit,
  onUnschedule,
  onCancel,
  onAssign,
  onUnassign,
}: {
  organizationId: string;
  index: number;
  visit: Visit;
  organizationTimezone: string;
  canSchedule: boolean;
  canAssign: boolean;
  assignees: Assignee[];
  canEditTime: boolean;
  busy: boolean;
  onEdit: () => void;
  onUnschedule: () => void;
  onCancel: () => void;
  onAssign: (userId: string) => Promise<boolean>;
  onUnassign: (userId: string) => void;
}) {
  const dates = useDisplayFormat();
  const [pick, setPick] = useState('');
  const [suggesting, setSuggesting] = useState(false);
  const assigned = new Set(v.assignments.map((a) => a.userId));
  const available = assignees.filter((a) => !assigned.has(a.userId));
  const label = `Visit ${index}`;
  return (
    <li
      data-testid="job-visit"
      aria-label={label}
      className="grid gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <VisitStatusBadge status={v.status} />
          <span data-testid="visit-window" className="font-medium">
            {v.startAt && v.endAt
              ? formatWindow(
                  dates.format,
                  { startAt: v.startAt, endAt: v.endAt, timezone: v.timezone },
                  v.timezone !== organizationTimezone,
                )
              : 'Not booked yet'}
          </span>
        </div>
        {canSchedule ? (
          <div className="flex flex-wrap gap-2">
            {checkVisitAction(v.status, 'schedule').ok ? (
              <button type="button" onClick={onEdit} disabled={busy} className={secondaryButton}>
                {v.startAt ? 'Reschedule' : 'Schedule'}
                {/* The visit number keeps each button's name unique for screen readers. */}
                <span className="sr-only"> {label.toLowerCase()}</span>
              </button>
            ) : null}
            {checkVisitAction(v.status, 'unschedule').ok ? (
              <button
                type="button"
                onClick={onUnschedule}
                disabled={busy}
                className={secondaryButton}
              >
                Unschedule
              </button>
            ) : null}
            {checkVisitAction(v.status, 'cancel').ok ? (
              <button
                type="button"
                onClick={onCancel}
                disabled={busy}
                className={`${secondaryButton} text-danger`}
              >
                Cancel visit
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      {v.series ? (
        <p className="inline-flex items-center gap-1 text-label text-secondary">
          <Repeat aria-hidden="true" className="size-3.5" />
          {v.series.detached ? 'Part of a series · changed on its own' : 'Part of a series'}
        </p>
      ) : null}
      {v.cancelReason ? (
        <p className="text-label text-secondary">Cancelled: {v.cancelReason}</p>
      ) : null}
      {v.instructions ? <p className="whitespace-pre-wrap text-body">{v.instructions}</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-label text-secondary">Technicians:</span>
        {v.assignments.length === 0 ? (
          <span className="text-label font-medium text-warning">Unassigned</span>
        ) : (
          <ul className="flex flex-wrap gap-2" aria-label={`${label} technicians`}>
            {v.assignments.map((a) => (
              <li
                key={a.userId}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-muted py-0.5 pl-3 pr-1 text-label"
              >
                {a.name}
                {canAssign ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onUnassign(a.userId)}
                    aria-label={`Remove ${a.name} from ${label.toLowerCase()}`}
                    className="inline-flex size-6 items-center justify-center rounded-full hover:bg-surface"
                  >
                    <X aria-hidden="true" className="size-3.5" />
                  </button>
                ) : (
                  <span className="pr-2" />
                )}
              </li>
            ))}
          </ul>
        )}
        {canAssign && v.startAt && available.length > 0 ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => setSuggesting(true)}
            className={`${secondaryButton} ml-auto`}
          >
            <Sparkles aria-hidden="true" className="size-4" />
            Suggest technicians
          </button>
        ) : null}
        {canAssign && available.length > 0 ? (
          <span className="flex items-center gap-2">
            <select
              aria-label={`Technician for ${label.toLowerCase()}`}
              value={pick}
              onChange={(e) => setPick(e.target.value)}
              className={inputClass}
            >
              <option value="">Choose a team member…</option>
              {available.map((a) => (
                <option key={a.userId} value={a.userId}>
                  {a.name} · {a.role}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!pick || busy}
              onClick={() => void onAssign(pick).then((ok) => ok && setPick(''))}
              className={secondaryButton}
            >
              <UserPlus aria-hidden="true" className="size-4" />
              Assign
            </button>
          </span>
        ) : null}
      </div>
      <TimeEntries organizationId={organizationId} visit={v} label={label} canEdit={canEditTime} />
      {suggesting ? (
        <SuggestionsDialog
          organizationId={organizationId}
          visitId={v.id}
          label={label}
          onAssign={onAssign}
          onClose={() => setSuggesting(false)}
        />
      ) : null}
    </li>
  );
}

function VisitDialog({
  visit,
  organizationTimezone,
  expectedMinutes,
  assignees,
  onCancel,
  onSubmit,
}: {
  visit: Visit | null;
  organizationTimezone: string;
  expectedMinutes: number | null;
  assignees: Assignee[];
  onCancel: () => void;
  onSubmit: (body: Record<string, unknown>) => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const timezone = visit?.timezone ?? organizationTimezone;
  const start = visit?.startAt ? instantToWallTime(Date.parse(visit.startAt), timezone) : null;
  const end = visit?.endAt ? instantToWallTime(Date.parse(visit.endAt), timezone) : null;
  const defaultEnd = (() => {
    const minutes = Math.min(expectedMinutes ?? 120, 10 * 60);
    const total = 9 * 60 + minutes;
    return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  })();

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const text = (k: string) => String(data.get(k) ?? '').trim();
    const zone = text('timezone');
    const date = text('date');
    const body: Record<string, unknown> = { timezone: zone, instructions: text('instructions') };
    if (!visit) body.assigneeIds = data.getAll('assigneeIds').map(String);
    if (date) {
      const startAt = wallTimeToInstant(date, text('start'), zone);
      const endAt = wallTimeToInstant(date, text('end'), zone);
      if (startAt === null || endAt === null) {
        setError('Enter a date, a start time and an end time.');
        return;
      }
      if (endAt <= startAt) {
        setError('The end time must be after the start time.');
        return;
      }
      body.startAt = new Date(startAt).toISOString();
      body.endAt = new Date(endAt).toISOString();
    } else if (visit) {
      setError('Choose a date, or use Unschedule to clear the booking.');
      return;
    }
    setError(null);
    setPending(true);
    await onSubmit(body);
    setPending(false);
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="visit-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      className="m-auto w-full max-w-lg rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40"
    >
      <form onSubmit={submit} className="grid gap-4">
        <h2 id="visit-dialog-title" className="text-title-sm font-semibold">
          {visit ? (visit.startAt ? 'Reschedule visit' : 'Schedule visit') : 'Add visit'}
        </h2>
        {error ? (
          <p role="alert" className="text-label font-medium text-danger">
            {error}
          </p>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="grid gap-1 text-label font-medium">
            Date
            <input type="date" name="date" defaultValue={start?.date} className={inputClass} />
          </label>
          <label className="grid gap-1 text-label font-medium">
            Start
            <input
              type="time"
              name="start"
              defaultValue={start?.time ?? '09:00'}
              className={inputClass}
            />
          </label>
          <label className="grid gap-1 text-label font-medium">
            End
            <input
              type="time"
              name="end"
              defaultValue={end?.time ?? defaultEnd}
              className={inputClass}
            />
          </label>
        </div>
        {visit ? null : (
          <p className="text-caption text-secondary">
            Leave the date empty to add the visit unscheduled.
          </p>
        )}
        <label className="grid gap-1 text-label font-medium">
          Time zone
          <select name="timezone" defaultValue={timezone} className={inputClass}>
            {timeZones.map((z) => (
              <option key={z} value={z}>
                {z.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
        </label>
        {assignees.length > 0 ? (
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-label font-medium">Technicians</legend>
            {assignees.map((a) => (
              <label key={a.userId} className="flex items-center gap-2 text-body">
                <input type="checkbox" name="assigneeIds" value={a.userId} className="size-4" />
                {a.name} <span className="text-secondary">· {a.role}</span>
              </label>
            ))}
          </fieldset>
        ) : null}
        <label className="grid gap-1 text-label font-medium">
          Visit instructions
          <textarea
            name="instructions"
            rows={2}
            maxLength={5000}
            defaultValue={visit?.instructions}
            className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body font-normal"
          />
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={secondaryButton}>
            Cancel
          </button>
          <button type="submit" disabled={pending} className={primaryButton}>
            {visit ? 'Save visit' : 'Add visit'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
