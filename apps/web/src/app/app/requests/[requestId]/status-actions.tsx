'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Request } from '@fsm/contracts';
import { checkRequestTransition, manualRequestTransitions } from '@fsm/domain';
import { useFeedback } from '@/components/feedback';
import { secondaryButton } from '@/components/ui';
import { sendJson } from '@/lib/client-api';

type Status = Request['status'];

const ACTION_LABELS: Partial<Record<Status, string>> = {
  contacted: 'Mark contacted',
  qualified: 'Mark qualified',
  declined: 'Decline',
  closed: 'Close request',
  new: 'Reopen',
};

const NEEDS_REASON: Status[] = ['declined', 'closed', 'new'];

/** REQ-002: only the transitions PRD 7.1 allows by hand are offered. */
export function StatusActions({
  organizationId,
  request,
  canReopen,
}: {
  organizationId: string;
  request: Request;
  canReopen: boolean;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [asking, setAsking] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);

  const options = manualRequestTransitions(request.status).filter((to) => {
    const check = checkRequestTransition(request.status, to);
    return check.ok && (!check.reopen || canReopen);
  });
  if (options.length === 0) return null;

  async function move(status: Status, reason?: string) {
    setBusy(true);
    const result = await sendJson(
      `/api/v1/requests/${request.id}/status`,
      { status, version: request.version, ...(reason ? { reason } : {}) },
      { organizationId },
    );
    setBusy(false);
    setAsking(null);
    if (result.ok) {
      toast(`${request.number} is now ${status === 'new' ? 'reopened' : status}.`);
      router.refresh();
    } else {
      toast(result.problem.detail ?? 'The status was not changed.', 'error');
      if (result.status === 409) router.refresh();
    }
  }

  return (
    <div className="flex flex-wrap gap-2">
      {options.map((to) => (
        <button
          key={to}
          type="button"
          disabled={busy}
          onClick={() => (NEEDS_REASON.includes(to) ? setAsking(to) : void move(to))}
          className={`${secondaryButton} ${to === 'declined' ? 'text-danger' : ''}`}
        >
          {ACTION_LABELS[to]}
        </button>
      ))}
      {asking ? (
        <ReasonDialog
          title={`${ACTION_LABELS[asking]} ${request.number}`}
          onCancel={() => setAsking(null)}
          onSubmit={(reason) => void move(asking, reason)}
        />
      ) : null}
    </div>
  );
}

function ReasonDialog({
  title,
  onCancel,
  onSubmit,
}: {
  title: string;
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
          Reason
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
        <p className="text-caption text-secondary">Saved in the request history.</p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={secondaryButton}>
            Cancel
          </button>
          <button
            type="submit"
            className="inline-flex h-10 items-center rounded-md bg-brand px-4 font-medium text-brand-contrast hover:bg-brand-hover"
          >
            Confirm
          </button>
        </div>
      </form>
    </dialog>
  );
}
