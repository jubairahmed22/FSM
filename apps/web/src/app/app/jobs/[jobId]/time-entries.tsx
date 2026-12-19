'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Pencil } from 'lucide-react';
import type { TimeEntryDto, Visit } from '@fsm/contracts';
import { instantToWallTime, wallTimeToInstant } from '@fsm/domain';
import { useDisplayFormat } from '@/components/display-format';
import { useFeedback } from '@/components/feedback';
import { primaryButton, secondaryButton } from '@/components/ui';
import { fieldErrors, sendJson } from '@/lib/client-api';

const KIND_LABELS: Record<TimeEntryDto['kind'], string> = {
  travel: 'Travel',
  on_site: 'On site',
};
const input = 'h-10 rounded-md border border-border-strong bg-surface px-3 text-body';

/** Whole minutes between two instants, as "1 h 05 min". */
function duration(startedAt: string, endedAt: string): string {
  const minutes = Math.max(0, Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / 60_000));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
}

/**
 * TEC-004: the time technicians clocked on a visit, shown to the office with totals by kind.
 * People who can update jobs correct an entry with a reason; the change is audited and the
 * entry is marked as corrected. Times are shown and entered in the visit's time zone.
 */
export function TimeEntries({
  organizationId,
  visit,
  label,
  canEdit,
}: {
  organizationId: string;
  visit: Visit;
  label: string;
  canEdit: boolean;
}) {
  const dates = useDisplayFormat(visit.timezone);
  const [editing, setEditing] = useState<TimeEntryDto | null>(null);
  const entries = visit.timeEntries;
  if (entries.length === 0) return null;
  const totals = new Map<TimeEntryDto['kind'], number>();
  for (const e of entries) {
    if (!e.endedAt) continue;
    totals.set(e.kind, (totals.get(e.kind) ?? 0) + Date.parse(e.endedAt) - Date.parse(e.startedAt));
  }
  const at = (iso: string) => dates.dateTime(iso);
  return (
    <section aria-label={`${label} time`} className="grid gap-2">
      <h3 className="text-label font-medium text-secondary">Time on this visit</h3>
      <table className="w-full text-left text-label">
        <thead className="text-secondary">
          <tr>
            <th scope="col" className="py-1 pr-3 font-medium">
              Who
            </th>
            <th scope="col" className="py-1 pr-3 font-medium">
              Kind
            </th>
            <th scope="col" className="py-1 pr-3 font-medium">
              From
            </th>
            <th scope="col" className="py-1 pr-3 font-medium">
              To
            </th>
            <th scope="col" className="py-1 pr-3 font-medium">
              Length
            </th>
            {canEdit ? (
              <th scope="col" className="py-1 font-medium">
                <span className="sr-only">Correct</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.id} className="border-t border-border" data-testid="time-entry">
              <td className="py-1 pr-3">{e.user.name}</td>
              <td className="py-1 pr-3">
                {KIND_LABELS[e.kind]}
                {e.edited ? <span className="text-secondary"> · corrected</span> : null}
              </td>
              <td className="py-1 pr-3">{at(e.startedAt)}</td>
              <td className="py-1 pr-3">{e.endedAt ? at(e.endedAt) : 'Clock running'}</td>
              <td className="py-1 pr-3">{e.endedAt ? duration(e.startedAt, e.endedAt) : '—'}</td>
              {canEdit ? (
                <td className="py-1">
                  <button
                    type="button"
                    onClick={() => setEditing(e)}
                    aria-label={`Correct ${KIND_LABELS[e.kind].toLowerCase()} time of ${e.user.name}`}
                    className="inline-flex size-8 items-center justify-center rounded-md hover:bg-surface-muted"
                  >
                    <Pencil aria-hidden="true" className="size-4" />
                  </button>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
      {totals.size ? (
        <p className="text-label text-secondary" data-testid="time-totals">
          Total:{' '}
          {[...totals]
            .map(
              ([kind, ms]) =>
                `${KIND_LABELS[kind]} ${duration(new Date(0).toISOString(), new Date(ms).toISOString())}`,
            )
            .join(' · ')}
        </p>
      ) : null}
      {editing ? (
        <CorrectTimeDialog
          organizationId={organizationId}
          entry={editing}
          timeZone={visit.timezone}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </section>
  );
}

function CorrectTimeDialog({
  organizationId,
  entry,
  timeZone,
  onClose,
}: {
  organizationId: string;
  entry: TimeEntryDto;
  timeZone: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const start = instantToWallTime(Date.parse(entry.startedAt), timeZone);
  const end = entry.endedAt ? instantToWallTime(Date.parse(entry.endedAt), timeZone) : null;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const startMs = wallTimeToInstant(
      String(f.get('startDate')),
      String(f.get('startTime')),
      timeZone,
    );
    const endMs =
      f.get('endDate') && f.get('endTime')
        ? wallTimeToInstant(String(f.get('endDate')), String(f.get('endTime')), timeZone)
        : null;
    if (startMs === null || (end && endMs === null)) {
      setError('Enter a date and time that exist in this time zone.');
      return;
    }
    setBusy(true);
    const r = await sendJson<TimeEntryDto>(
      `/api/v1/time-entries/${entry.id}`,
      {
        startedAt: new Date(startMs).toISOString(),
        endedAt: endMs === null ? null : new Date(endMs).toISOString(),
        reason: String(f.get('reason') ?? ''),
        version: entry.version,
      },
      { method: 'PATCH', organizationId },
    );
    setBusy(false);
    if (r.ok) {
      toast('Time corrected.', 'success');
      onClose();
      router.refresh();
      return;
    }
    const fields = fieldErrors(r.problem);
    setError(Object.values(fields)[0] ?? r.problem.detail ?? 'That did not work. Try again.');
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="time-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="m-auto w-full max-w-md rounded-lg border border-border bg-surface p-5 text-left text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40"
    >
      <form onSubmit={submit} className="grid gap-3">
        <h2 id="time-title" className="text-title-sm font-semibold">
          Correct {KIND_LABELS[entry.kind].toLowerCase()} time of {entry.user.name}
        </h2>
        <p className="text-caption text-secondary">Times are in {timeZone}.</p>
        <fieldset className="grid grid-cols-2 gap-2">
          <legend className="mb-1 text-label font-medium">Started</legend>
          <input
            type="date"
            name="startDate"
            required
            defaultValue={start.date}
            aria-label="Start date"
            className={input}
          />
          <input
            type="time"
            name="startTime"
            required
            defaultValue={start.time}
            aria-label="Start time"
            className={input}
          />
        </fieldset>
        <fieldset className="grid grid-cols-2 gap-2">
          <legend className="mb-1 text-label font-medium">
            Ended{end ? '' : ' (leave empty while the clock runs)'}
          </legend>
          <input
            type="date"
            name="endDate"
            required={!!end}
            defaultValue={end?.date}
            aria-label="End date"
            className={input}
          />
          <input
            type="time"
            name="endTime"
            required={!!end}
            defaultValue={end?.time}
            aria-label="End time"
            className={input}
          />
        </fieldset>
        <label className="grid gap-1 text-label font-medium">
          Reason
          <textarea
            name="reason"
            required
            rows={2}
            maxLength={500}
            className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body font-normal"
          />
        </label>
        <p className="text-caption text-secondary">
          The change and reason are kept in the history.
        </p>
        {error ? (
          <p role="alert" className="text-label text-danger">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={secondaryButton}>
            Cancel
          </button>
          <button type="submit" disabled={busy} className={primaryButton}>
            Save correction
          </button>
        </div>
      </form>
    </dialog>
  );
}
