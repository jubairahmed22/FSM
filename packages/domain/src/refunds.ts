import { toMinor } from './money.js';

/**
 * FIN-007 with D-4: refunds that are not settled the moment they are recorded. A refund request
 * exists when a second person must approve it first, or when the money goes back through the
 * payment provider (an online payment is refunded to the card or bank account it came from).
 * Only a confirmed refund lowers what the invoice counts as paid.
 */
export const REFUND_REQUEST_STATUSES = [
  'awaiting_approval',
  'rejected',
  'processing',
  'succeeded',
  'failed',
] as const;
export type RefundRequestStatus = (typeof REFUND_REQUEST_STATUSES)[number];

export const REFUND_REQUEST_STATUS_LABELS: Record<RefundRequestStatus, string> = {
  awaiting_approval: 'Waiting for approval',
  rejected: 'Not approved',
  processing: 'Refund pending',
  succeeded: 'Refunded',
  failed: 'Refund failed',
};

/** Statuses that still hold part of the payment, so it cannot be refunded twice. */
export const OPEN_REFUND_REQUEST_STATUSES: readonly RefundRequestStatus[] = [
  'awaiting_approval',
  'processing',
];

/** What the provider reports about a refund it was asked to make. */
export type ProviderRefundStatus = 'pending' | 'succeeded' | 'failed';

/** Scale used to compare amounts in different currencies' minor units with the threshold. */
const COMPARE_DIGITS = 6;

/**
 * Two-person rule: a refund of at least the business's threshold waits for someone else to
 * approve it. No threshold (the default) means no approval step.
 */
export function refundNeedsApproval(amount: string, threshold: string | null): boolean {
  if (threshold === null) return false;
  return toMinor(amount, COMPARE_DIGITS) >= toMinor(threshold, COMPARE_DIGITS);
}

/** The requester can withdraw their own request but never approve it. */
export function refundDecisionAllowed(input: {
  decision: 'approve' | 'reject';
  requestedByUserId: string | null;
  deciderUserId: string;
  deciderCanApprove: boolean;
}): { ok: true } | { ok: false; code: 'own_request' | 'not_approver' } {
  const own = input.requestedByUserId === input.deciderUserId;
  if (input.decision === 'approve') {
    if (own) return { ok: false, code: 'own_request' };
    return input.deciderCanApprove ? { ok: true } : { ok: false, code: 'not_approver' };
  }
  return own || input.deciderCanApprove ? { ok: true } : { ok: false, code: 'not_approver' };
}

export type RefundEffect =
  /** Record the refund: the invoice's paid amount goes down. */
  | 'record'
  /** A refund that had succeeded was returned (e.g. the card was closed): the money is back. */
  | 'return'
  | 'none';

/**
 * Moves a request to what the provider reported. Provider events can arrive late, twice or out
 * of order; a final state is never left except for a succeeded refund that later fails.
 */
export function nextRefundRequestStatus(
  current: RefundRequestStatus,
  reported: ProviderRefundStatus,
): { changed: boolean; status: RefundRequestStatus; effect: RefundEffect } {
  if (current === 'processing') {
    if (reported === 'succeeded') return { changed: true, status: 'succeeded', effect: 'record' };
    if (reported === 'failed') return { changed: true, status: 'failed', effect: 'none' };
  }
  if (current === 'succeeded' && reported === 'failed') {
    return { changed: true, status: 'failed', effect: 'return' };
  }
  return { changed: false, status: current, effect: 'none' };
}
