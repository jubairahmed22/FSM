'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { PersonConflicts } from '@fsm/contracts';
import { primaryButton, secondaryButton } from './ui';

/** Lists each person's conflicts; blocking ones first and marked as such (SCH-003). */
export function ConflictList({ people }: { people: PersonConflicts[] }) {
  const shown = people.filter((p) => p.conflicts.length > 0);
  if (shown.length === 0) return null;
  return (
    <ul className="grid gap-2" data-testid="conflicts">
      {shown.map((p) => (
        <li key={p.userId} className="grid gap-1">
          <span className="text-label font-semibold">{p.name}</span>
          <ul className="grid gap-1">
            {[...p.conflicts]
              .sort((a, b) => Number(b.blocking) - Number(a.blocking))
              .map((c, i) => (
                <li
                  key={i}
                  className={`flex items-start gap-2 text-label ${c.blocking ? 'text-danger' : 'text-warning'}`}
                >
                  <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  <span>
                    <span className="sr-only">{c.blocking ? 'Conflict: ' : 'Warning: '}</span>
                    {c.message}
                  </span>
                </li>
              ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

/**
 * Shown when the API refuses a booking with `schedule_conflict`. People with the override
 * permission can book anyway with a reason, which is audited; others can only go back.
 */
export function ConflictDialog({
  people,
  canOverride,
  onCancel,
  onOverride,
}: {
  people: PersonConflicts[];
  canOverride: boolean;
  onCancel: () => void;
  onOverride: (reason: string) => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const reason = String(new FormData(e.currentTarget).get('reason') ?? '').trim();
    if (!reason) {
      setError('Give a reason for booking over the conflict.');
      return;
    }
    setPending(true);
    await onOverride(reason);
    setPending(false);
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="conflict-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      className="m-auto w-full max-w-lg rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40"
    >
      <form onSubmit={submit} className="grid gap-4">
        <h2 id="conflict-dialog-title" className="text-title-sm font-semibold">
          Scheduling conflict
        </h2>
        <p className="text-body text-secondary">
          This booking clashes with existing work or time away.
        </p>
        <ConflictList people={people} />
        {canOverride ? (
          <label className="grid gap-1 text-label font-medium">
            Reason for booking anyway
            <textarea
              name="reason"
              rows={2}
              maxLength={500}
              aria-describedby="conflict-reason-hint"
              className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body font-normal"
            />
            <span id="conflict-reason-hint" className="text-caption font-normal text-secondary">
              The reason and the conflicts are recorded in the audit log.
            </span>
          </label>
        ) : (
          <p className="text-label text-secondary">
            Choose another time or technician. Booking over a conflict needs the “Confirm
            double-bookings” permission.
          </p>
        )}
        {error ? (
          <p role="alert" className="text-label font-medium text-danger">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={secondaryButton}>
            Go back
          </button>
          {canOverride ? (
            <button type="submit" disabled={pending} className={primaryButton}>
              Book anyway
            </button>
          ) : null}
        </div>
      </form>
    </dialog>
  );
}
