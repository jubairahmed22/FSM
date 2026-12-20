'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Star } from 'lucide-react';
import type { ReviewRequestBlocker, ReviewRequestStatus } from '@fsm/contracts';
import { DeliveryStatus } from '@/components/delivery-status';
import { useFeedback } from '@/components/feedback';
import { secondaryButton, textLink } from '@/components/ui';
import { sendJson } from '@/lib/client-api';

const BLOCKERS: Partial<Record<ReviewRequestBlocker, string>> = {
  no_review_link: 'Add your review page link in notification settings to ask for reviews.',
  no_customer_email: 'This customer has no email address on their record.',
};

/**
 * VIS-030: ask the customer once for a review after a completed job. The email carries the same
 * direct link for everyone — no satisfaction check first and no incentive.
 */
export function ReviewRequestPanel({
  organizationId,
  jobId,
  status,
  requestedAtLabel,
  scheduledForLabel,
  canSend,
  canManageSettings,
}: {
  organizationId: string;
  jobId: string;
  status: ReviewRequestStatus;
  /** The request time in the organization's format, formatted on the server. */
  requestedAtLabel: string | null;
  /** When the automatic request goes out, in the organization's format; null when none. */
  scheduledForLabel: string | null;
  canSend: boolean;
  canManageSettings: boolean;
}) {
  const router = useRouter();
  const { toast, confirm } = useFeedback();
  const [busy, setBusy] = useState(false);
  const request = status.request;

  async function send() {
    const ok = await confirm({
      title: 'Ask for a review?',
      body: 'The customer gets one email with your review link. You can only ask once per job.',
      confirmLabel: 'Send request',
    });
    if (!ok) return;
    setBusy(true);
    const r = await sendJson<ReviewRequestStatus>(
      `/api/v1/jobs/${jobId}/review-request`,
      undefined,
      {
        organizationId,
      },
    );
    setBusy(false);
    if (!r.ok) return toast(r.problem.detail ?? 'Not sent. Try again.', 'error');
    toast(
      r.data.request?.delivery.status === 'suppressed'
        ? 'Recorded, but not emailed: the customer turned service emails off.'
        : 'Review request on its way.',
      r.data.request?.delivery.status === 'suppressed' ? 'info' : 'success',
    );
    router.refresh();
  }

  const hint = status.blocker ? BLOCKERS[status.blocker] : undefined;
  return (
    <section
      aria-labelledby="review-heading"
      data-testid="review-request"
      className="grid gap-2 rounded-lg border border-border bg-surface p-4"
    >
      <h2 id="review-heading" className="flex items-center gap-2 text-title-sm font-semibold">
        <Star className="size-4" aria-hidden /> Customer review
      </h2>
      {request ? (
        <div className="grid gap-1 text-label">
          <p>
            {request.requestedBy
              ? `Asked by ${request.requestedBy.name}`
              : 'Sent automatically after completion'}{' '}
            on {requestedAtLabel ?? request.requestedAt}
            {request.recipientEmail ? ` · ${request.recipientEmail}` : ''}
          </p>
          <div>
            <DeliveryStatus
              status={request.delivery.status}
              suppressReason={request.delivery.suppressReason}
            />
          </div>
        </div>
      ) : (
        <>
          {status.scheduledFor ? (
            <p className="text-label" data-testid="review-scheduled">
              Goes out automatically on {scheduledForLabel ?? status.scheduledFor}.
              {canSend ? ' You can send it now instead.' : ''}
            </p>
          ) : (
            <p className="text-label text-secondary">
              Email the customer your review link. Everyone gets the same link, whatever their
              experience.
            </p>
          )}
          {hint ? (
            <p className="text-label text-secondary">
              {hint}{' '}
              {status.blocker === 'no_review_link' && canManageSettings ? (
                <Link href="/app/settings/notifications" className={textLink}>
                  Notification settings
                </Link>
              ) : null}
            </p>
          ) : null}
          {canSend ? (
            <div>
              <button
                type="button"
                className={secondaryButton}
                disabled={busy || status.blocker !== null}
                onClick={() => void send()}
              >
                {status.scheduledFor ? 'Send now' : 'Ask for a review'}
              </button>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
