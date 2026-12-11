'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Repeat } from 'lucide-react';
import type { Assignee, VisitSeries } from '@fsm/contracts';
import { ReasonDialog } from '@/components/reason-dialog';
import { primaryButton, secondaryButton } from '@/components/ui';

const inputClass = 'h-10 rounded-md border border-border-strong bg-surface px-3 text-body';
const timeZones = Intl.supportedValuesOf('timeZone');
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

type Call = (path: string, body: unknown, method?: string, done?: string) => Promise<boolean>;

/** SCH-008: the job's recurring series, with series-wide changes and ending. */
export function SeriesList({
  series,
  canSchedule,
  busy,
  call,
}: {
  series: VisitSeries[];
  canSchedule: boolean;
  busy: boolean;
  call: Call;
}) {
  const [editing, setEditing] = useState<VisitSeries | null>(null);
  const [ending, setEnding] = useState<VisitSeries | null>(null);
  if (series.length === 0) return null;
  return (
    <>
      <ul className="grid gap-2" aria-label="Recurring visits">
        {series.map((s) => (
          <li
            key={s.id}
            data-testid="visit-series"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-muted px-4 py-3"
          >
            <div className="grid gap-0.5">
              <span className="inline-flex items-center gap-2 font-medium">
                <Repeat aria-hidden="true" className="size-4" />
                {s.description}
              </span>
              <span className="text-label text-secondary">
                {s.startTime} for {s.durationMinutes} min · {s.timezone.replace(/_/g, ' ')} ·{' '}
                {s.endedAt
                  ? 'Ended'
                  : `${s.upcoming} upcoming visit${s.upcoming === 1 ? '' : 's'} follow the series`}
              </span>
            </div>
            {canSchedule && !s.endedAt ? (
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setEditing(s)}
                  className={secondaryButton}
                >
                  Change series
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setEnding(s)}
                  className={`${secondaryButton} text-danger`}
                >
                  End series
                </button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {editing ? (
        <EditSeriesDialog
          series={editing}
          onCancel={() => setEditing(null)}
          onSubmit={async (body) => {
            const ok = await call(
              `/api/v1/visit-series/${editing.id}`,
              { ...body, version: editing.version },
              'PATCH',
              'Upcoming visits updated.',
            );
            if (ok) setEditing(null);
          }}
        />
      ) : null}
      {ending ? (
        <ReasonDialog
          title="End series"
          hint="Upcoming visits in the series are cancelled with this reason; past visits stay."
          confirmLabel="End series"
          onCancel={() => setEnding(null)}
          onSubmit={(reason) =>
            void call(
              `/api/v1/visit-series/${ending.id}/end`,
              { version: ending.version, reason },
              'POST',
              'Series ended.',
            ).then(() => setEnding(null))
          }
        />
      ) : null}
    </>
  );
}

function useModal() {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return ref;
}

const dialogClass =
  'm-auto w-full max-w-lg rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40';

export function CreateSeriesDialog({
  organizationTimezone,
  today,
  expectedMinutes,
  assignees,
  onCancel,
  onSubmit,
}: {
  organizationTimezone: string;
  today: string;
  expectedMinutes: number | null;
  assignees: Assignee[];
  onCancel: () => void;
  onSubmit: (body: Record<string, unknown>) => Promise<void>;
}) {
  const ref = useModal();
  const [frequency, setFrequency] = useState<'daily' | 'weekly' | 'monthly'>('weekly');
  const [endType, setEndType] = useState<'count' | 'until'>('count');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const text = (k: string) => String(data.get(k) ?? '').trim();
    const startDate = text('startDate');
    if (!startDate) {
      setError('Choose the first date.');
      return;
    }
    const until = text('until');
    if (endType === 'until' && !until) {
      setError('Choose the last date.');
      return;
    }
    setError(null);
    setPending(true);
    await onSubmit({
      frequency,
      interval: Number(text('interval') || 1),
      weekdays: frequency === 'weekly' ? data.getAll('weekdays').map(Number) : [],
      startDate,
      startTime: text('startTime'),
      durationMinutes: Number(text('durationMinutes')),
      timezone: text('timezone'),
      end:
        endType === 'count'
          ? { type: 'count', count: Number(text('count') || 1) }
          : { type: 'until', until },
      instructions: text('instructions'),
      assigneeIds: data.getAll('assigneeIds').map(String),
    });
    setPending(false);
  }

  const unit = { daily: 'days', weekly: 'weeks', monthly: 'months' }[frequency];
  return (
    <dialog
      ref={ref}
      aria-labelledby="series-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      className={dialogClass}
    >
      <form onSubmit={submit} className="grid gap-4">
        <h2 id="series-dialog-title" className="text-title-sm font-semibold">
          Repeat visits
        </h2>
        <p className="text-caption text-secondary">
          Each visit is booked at the same local time, also across daylight-saving changes. You can
          still move or cancel a single visit later.
        </p>
        {error ? (
          <p role="alert" className="text-label font-medium text-danger">
            {error}
          </p>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-label font-medium">
            Repeats
            <select
              name="frequency"
              value={frequency}
              onChange={(e) => setFrequency(e.target.value as typeof frequency)}
              className={inputClass}
            >
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly (same day of the month)</option>
            </select>
          </label>
          <label className="grid gap-1 text-label font-medium">
            Every ({unit})
            <input
              type="number"
              name="interval"
              min={1}
              max={52}
              defaultValue={1}
              className={inputClass}
            />
          </label>
        </div>
        {frequency === 'weekly' ? (
          <fieldset className="grid gap-1">
            <legend className="mb-1 text-label font-medium">On</legend>
            <div className="flex flex-wrap gap-3">
              {WEEKDAYS.map((d, i) => (
                <label key={d} className="flex items-center gap-1 text-body">
                  <input type="checkbox" name="weekdays" value={i + 1} className="size-4" />
                  {d}
                </label>
              ))}
            </div>
            <span className="text-caption text-secondary">
              None ticked: the first date&apos;s weekday.
            </span>
          </fieldset>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="grid gap-1 text-label font-medium">
            First date
            <input
              type="date"
              name="startDate"
              min={today}
              defaultValue={today}
              className={inputClass}
            />
          </label>
          <label className="grid gap-1 text-label font-medium">
            Start
            <input type="time" name="startTime" defaultValue="09:00" className={inputClass} />
          </label>
          <label className="grid gap-1 text-label font-medium">
            Minutes
            <input
              type="number"
              name="durationMinutes"
              min={5}
              max={1440}
              defaultValue={Math.min(expectedMinutes ?? 120, 1440)}
              className={inputClass}
            />
          </label>
        </div>
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-label font-medium">Ends</legend>
          <label className="flex items-center gap-2 text-body">
            <input
              type="radio"
              name="endType"
              checked={endType === 'count'}
              onChange={() => setEndType('count')}
              className="size-4"
            />
            After
            <input
              type="number"
              name="count"
              min={1}
              max={200}
              defaultValue={6}
              aria-label="Number of visits"
              disabled={endType !== 'count'}
              className={`${inputClass} w-20`}
            />
            visits
          </label>
          <label className="flex items-center gap-2 text-body">
            <input
              type="radio"
              name="endType"
              checked={endType === 'until'}
              onChange={() => setEndType('until')}
              className="size-4"
            />
            On
            <input
              type="date"
              name="until"
              min={today}
              aria-label="Last date"
              disabled={endType !== 'until'}
              className={inputClass}
            />
          </label>
        </fieldset>
        <label className="grid gap-1 text-label font-medium">
          Time zone
          <select name="timezone" defaultValue={organizationTimezone} className={inputClass}>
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
            className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body font-normal"
          />
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={secondaryButton}>
            Cancel
          </button>
          <button type="submit" disabled={pending} className={primaryButton}>
            Book visits
          </button>
        </div>
      </form>
    </dialog>
  );
}

function EditSeriesDialog({
  series,
  onCancel,
  onSubmit,
}: {
  series: VisitSeries;
  onCancel: () => void;
  onSubmit: (body: Record<string, unknown>) => Promise<void>;
}) {
  const ref = useModal();
  const [pending, setPending] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setPending(true);
    await onSubmit({
      startTime: String(data.get('startTime')),
      durationMinutes: Number(data.get('durationMinutes')),
      instructions: String(data.get('instructions') ?? '').trim(),
    });
    setPending(false);
  }
  return (
    <dialog
      ref={ref}
      aria-labelledby="edit-series-title"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      className={dialogClass}
    >
      <form onSubmit={submit} className="grid gap-4">
        <h2 id="edit-series-title" className="text-title-sm font-semibold">
          Change series
        </h2>
        <p className="text-caption text-secondary">
          Applies to the {series.upcoming} upcoming visit{series.upcoming === 1 ? '' : 's'} that
          still follow the series. Visits you changed on their own keep their changes. To change the
          pattern, end this series and start a new one.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-label font-medium">
            Start
            <input
              type="time"
              name="startTime"
              defaultValue={series.startTime}
              className={inputClass}
            />
          </label>
          <label className="grid gap-1 text-label font-medium">
            Minutes
            <input
              type="number"
              name="durationMinutes"
              min={5}
              max={1440}
              defaultValue={series.durationMinutes}
              className={inputClass}
            />
          </label>
        </div>
        <label className="grid gap-1 text-label font-medium">
          Visit instructions
          <textarea
            name="instructions"
            rows={2}
            maxLength={5000}
            defaultValue={series.instructions}
            className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body font-normal"
          />
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={secondaryButton}>
            Cancel
          </button>
          <button type="submit" disabled={pending} className={primaryButton}>
            Update upcoming visits
          </button>
        </div>
      </form>
    </dialog>
  );
}
