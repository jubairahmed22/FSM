'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AlertTriangle, Ban, CheckCircle2, Clock, Hourglass } from 'lucide-react';
import type { Invoice, RefundRequest } from '@fsm/contracts';
import { REFUND_REQUEST_STATUS_LABELS, type RefundRequestStatus } from '@fsm/domain';
import { StatusBadge, type StatusTone } from '@fsm/design-system';
import { useFeedback } from '@/components/feedback';
import { formatMoney, primaryButton, secondaryButton } from '@/components/ui';
import { sendJson } from '@/lib/client-api';
import { PAYMENT_METHOD_LABELS } from '../status';

const STYLE: Record<RefundRequestStatus, { tone: StatusTone; icon: React.ReactNode }> = {
  awaiting_approval: { tone: 'warning', icon: <Hourglass /> },
  processing: { tone: 'info', icon: <Clock /> },
  succeeded: { tone: 'success', icon: <CheckCircle2 /> },
  rejected: { tone: 'neutral', icon: <Ban /> },
  failed: { tone: 'danger', icon: <AlertTriangle /> },
};

/**
 * FIN-007: refunds of one payment that are not settled, or did not happen: waiting for a second
 * person, pending at the payment provider, turned down, or failed. Confirmed ones show as
 * refund rows; their requests are not repeated here.
 */
export function RefundRequestRows({
  organizationId,
  locale,
  invoice,
  requests,
  when,
  created,
  showActionsColumn,
}: {
  organizationId: string;
  locale: string;
  invoice: Invoice;
  requests: RefundRequest[];
  /** Created times in the organization's format, by request id. */
  when: Record<string, string>;
  /** Created dates in the organization's format, by request id. */
  created: Record<string, string>;
  showActionsColumn: boolean;
}) {
  return (
    <>
      {requests
        .filter((r) => r.status !== 'succeeded')
        .map((r) => (
          <tr
            key={r.id}
            data-testid="refund-request-row"
            className="border-t border-dashed border-border align-top text-label"
          >
            <td className="px-4 py-2 pl-8 text-secondary">{created[r.id]}</td>
            <td className="px-4 py-2">
              <span className="mb-1 block whitespace-nowrap">
                <StatusBadge tone={STYLE[r.status].tone} icon={STYLE[r.status].icon}>
                  {r.status === 'rejected' && r.decidedBy && r.decidedBy.id === r.requestedBy?.id
                    ? 'Withdrawn'
                    : REFUND_REQUEST_STATUS_LABELS[r.status]}
                </StatusBadge>
              </span>
              {r.kind === 'reversal'
                ? 'Reversal'
                : r.channel === 'provider'
                  ? 'Refund to the original payment method'
                  : `Refund by ${PAYMENT_METHOD_LABELS[r.method ?? 'other'].toLowerCase()}`}
              <span className="block whitespace-pre-line text-secondary">{r.reason}</span>
              {r.failureReason ? (
                <span className="block text-danger">{r.failureReason}</span>
              ) : null}
              {r.decisionNote ? (
                <span className="block text-secondary">
                  {r.decidedBy?.name ?? 'Approver'}: {r.decisionNote}
                </span>
              ) : null}
            </td>
            <td className="hidden px-4 py-2 text-secondary md:table-cell">
              Asked by {r.requestedBy?.name ?? '—'} · {when[r.id]}
            </td>
            <td className="px-4 py-2 text-right tabular-nums text-secondary">
              {r.status === 'awaiting_approval' || r.status === 'processing' ? '' : '('}−
              {formatMoney(r.amount, invoice.currency, locale)}
              {r.status === 'awaiting_approval' || r.status === 'processing' ? '' : ')'}
            </td>
            {showActionsColumn ? (
              <td className="px-4 py-2 text-right">
                <RequestActions
                  organizationId={organizationId}
                  locale={locale}
                  invoice={invoice}
                  request={r}
                />
              </td>
            ) : null}
          </tr>
        ))}
    </>
  );
}

function RequestActions({
  organizationId,
  locale,
  invoice,
  request,
}: {
  organizationId: string;
  locale: string;
  invoice: Invoice;
  request: RefundRequest;
}) {
  const router = useRouter();
  const { toast, confirm } = useFeedback();
  const [pending, setPending] = useState(false);
  if (request.allowedActions.length === 0) return null;
  const base = `/api/v1/invoices/${invoice.id}/refund-requests/${request.id}`;

  async function act(action: 'approve' | 'reject' | 'withdraw' | 'check') {
    const money = formatMoney(request.amount, invoice.currency, locale);
    if (action === 'approve' || action === 'reject') {
      const ok = await confirm(
        action === 'approve'
          ? {
              title: `Approve the ${money} refund?`,
              body:
                request.channel === 'provider'
                  ? 'The money goes back to the customer through the payment provider straight away. This cannot be undone.'
                  : 'The refund is recorded on the invoice. This cannot be undone.',
              confirmLabel: 'Approve refund',
            }
          : {
              title: `Turn down the ${money} refund?`,
              body: 'Nothing is refunded. The person who asked is told by email.',
              confirmLabel: 'Turn down',
              destructive: true,
            },
      );
      if (!ok) return;
    }
    setPending(true);
    const path =
      action === 'check'
        ? `${base}/check`
        : `${base}/${action === 'approve' ? 'approve' : 'reject'}`;
    const result = await sendJson<Invoice>(path, action === 'check' ? undefined : {}, {
      organizationId,
    });
    setPending(false);
    if (!result.ok) {
      toast(result.problem.detail ?? 'That did not work. Reload and try again.', 'error');
      router.refresh();
      return;
    }
    toast(
      {
        approve: 'Refund approved.',
        reject: 'Refund turned down.',
        withdraw: 'Refund request withdrawn.',
        check: 'Checked with the payment provider.',
      }[action],
    );
    router.refresh();
  }

  return (
    <div className="flex flex-wrap justify-end gap-1">
      {request.allowedActions.map((action) => (
        <button
          key={action}
          type="button"
          disabled={pending}
          onClick={() => void act(action)}
          className={`${action === 'approve' ? primaryButton : secondaryButton} h-8 px-2 text-label`}
        >
          {
            {
              approve: 'Approve',
              reject: 'Turn down',
              withdraw: 'Withdraw',
              check: 'Check status',
            }[action]
          }
        </button>
      ))}
    </div>
  );
}
