'use client';

import { useEffect, useRef, type FormEvent } from 'react';
import { secondaryButton } from './ui';

/** Modal asking for a reason that is recorded in the audit history. */
export function ReasonDialog({
  title,
  hint = 'Saved in the history.',
  label = 'Reason',
  confirmLabel = 'Confirm',
  onCancel,
  onSubmit,
}: {
  title: string;
  hint?: string;
  label?: string;
  confirmLabel?: string;
  onCancel: () => void;
  onSubmit: (reason: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const reason = String(new FormData(e.currentTarget).get('reason') ?? '').trim();
    if (reason) onSubmit(reason);
  }
  return (
    <dialog
      ref={ref}
      aria-labelledby="reason-title"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      className="m-auto w-full max-w-md rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40"
    >
      <form onSubmit={submit} className="grid gap-3">
        <h2 id="reason-title" className="text-title-sm font-semibold">
          {title}
        </h2>
        <label htmlFor="reason" className="text-label font-medium">
          {label}
        </label>
        <textarea
          id="reason"
          name="reason"
          required
          autoFocus
          rows={3}
          maxLength={1000}
          className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body"
        />
        <p className="text-caption text-secondary">{hint}</p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={secondaryButton}>
            Cancel
          </button>
          <button
            type="submit"
            className="inline-flex h-10 items-center rounded-md bg-brand px-4 font-medium text-brand-contrast hover:bg-brand-hover"
          >
            {confirmLabel}
          </button>
        </div>
      </form>
    </dialog>
  );
}
