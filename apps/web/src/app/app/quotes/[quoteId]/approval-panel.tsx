'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import type { Quote } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { primaryButton, secondaryButton } from '@/components/ui';
import { sendJson } from '@/lib/client-api';

/**
 * PRD 5.2: quotes at or above the business's approval amount are approved inside the team
 * before they reach the customer. Approvers approve here; anyone else asks for approval.
 */
export function ApprovalPanel({
  organizationId,
  quote,
  thresholdText,
  approvedAtText,
  requestedAtText,
  canApprove,
  canRequest,
}: {
  organizationId: string;
  quote: Quote;
  /** The approval amount, formatted as money. */
  thresholdText: string;
  approvedAtText: string | null;
  requestedAtText: string | null;
  canApprove: boolean;
  canRequest: boolean;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [busy, setBusy] = useState(false);
  const approval = quote.internalApproval;

  async function act(kind: 'approve' | 'request') {
    setBusy(true);
    const path =
      kind === 'approve'
        ? `/api/v1/quotes/${quote.id}/internal-approval`
        : `/api/v1/quotes/${quote.id}/internal-approval/request`;
    const result = await sendJson<Quote>(path, { version: quote.version }, { organizationId });
    setBusy(false);
    if (result.ok) {
      toast(
        kind === 'approve'
          ? `${quote.number} is approved and can be sent.`
          : 'Your approvers were emailed.',
      );
      router.refresh();
    } else {
      toast(
        result.problem.detail ??
          (kind === 'approve' ? 'The quote was not approved.' : 'The request was not sent.'),
        'error',
      );
      if (result.status === 409) router.refresh();
    }
  }

  if (approval.approved) {
    return (
      <p
        data-testid="quote-approval"
        className="mb-6 flex items-center gap-2 rounded-md border border-border bg-surface-muted p-3 text-body"
      >
        <ShieldCheck aria-hidden="true" className="size-4 text-success" />
        Approved internally
        {approval.approvedBy ? ` by ${approval.approvedBy.name}` : ''}
        {approvedAtText ? ` · ${approvedAtText}` : ''}
      </p>
    );
  }

  return (
    <section
      data-testid="quote-approval"
      aria-label="Internal approval"
      className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-surface-muted p-3 text-body"
    >
      <div>
        <p className="font-medium">Needs internal approval before it is sent</p>
        <p className="text-label text-secondary">
          Quotes of {thresholdText} or more are approved by your team first.
          {requestedAtText ? ` Approval asked for ${requestedAtText}.` : ''}
        </p>
      </div>
      {canApprove ? (
        <button
          type="button"
          className={primaryButton}
          disabled={busy}
          onClick={() => void act('approve')}
        >
          <ShieldCheck aria-hidden="true" className="size-4" />
          Approve quote
        </button>
      ) : canRequest ? (
        <button
          type="button"
          className={secondaryButton}
          disabled={busy}
          onClick={() => void act('request')}
        >
          {requestedAtText ? 'Ask again' : 'Ask for approval'}
        </button>
      ) : null}
    </section>
  );
}
