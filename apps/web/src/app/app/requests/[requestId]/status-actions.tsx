'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { Request } from '@fsm/contracts';
import { checkRequestTransition, manualRequestTransitions } from '@fsm/domain';
import { useFeedback } from '@/components/feedback';
import { ReasonDialog } from '@/components/reason-dialog';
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
          hint="Saved in the request history."
          onSubmit={(reason) => void move(asking, reason)}
        />
      ) : null}
    </div>
  );
}
