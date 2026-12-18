/**
 * FIN-006 / CUS-003 (plan C-7): online payments through a payment provider, independent of which
 * provider is chosen (decision D-4). A payment attempt starts `pending` when the customer is sent
 * to the provider. Only a signature-verified provider event, or the provider's own answer when
 * we ask it, moves it on: the customer's browser coming back is never proof of payment (PRD 7.4).
 */

export const ONLINE_PAYMENT_STATUSES = [
  'pending',
  'succeeded',
  'failed',
  'cancelled',
  'expired',
] as const;
export type OnlinePaymentStatus = (typeof ONLINE_PAYMENT_STATUSES)[number];

export const ONLINE_PAYMENT_STATUS_LABELS: Record<OnlinePaymentStatus, string> = {
  pending: 'Waiting for the provider',
  succeeded: 'Paid',
  failed: 'Failed',
  cancelled: 'Cancelled',
  expired: 'Expired',
};

/**
 * Providers the app has an adapter for (decision D-4: Stripe). `sandbox` is a simulated provider
 * for development and tests only; it is never offered in production.
 */
export const PAYMENT_PROVIDERS = ['sandbox', 'stripe'] as const;
export type PaymentProviderName = (typeof PAYMENT_PROVIDERS)[number];

export const PAYMENT_PROVIDER_LABELS: Record<PaymentProviderName, string> = {
  sandbox: 'Sandbox (test payments only)',
  stripe: 'Stripe',
};

/**
 * D-4: with Stripe, each business is paid into its own Stripe account (Connect, direct charges),
 * connected through Stripe-hosted onboarding. Customers can only pay online once Stripe says the
 * account can take card payments.
 */
export const PAYMENT_ACCOUNT_STATUSES = ['onboarding', 'ready', 'restricted'] as const;
export type PaymentAccountStatus = (typeof PAYMENT_ACCOUNT_STATUSES)[number];

export const PAYMENT_ACCOUNT_STATUS_LABELS: Record<PaymentAccountStatus, string> = {
  onboarding: 'Setup not finished',
  ready: 'Ready to take payments',
  restricted: 'Stripe needs more information',
};

/** A started attempt is reused for this long instead of starting another, so a double click charges once. */
export const ONLINE_PAYMENT_REUSE_MINUTES = 30;

/**
 * The status a provider report leads to. A success is final: money was taken and is recorded.
 * A failed, cancelled or expired attempt can still turn into a success (the customer retried on
 * the provider's page), but nothing else moves backwards, so a late or out-of-order event cannot
 * undo a later one.
 */
export function nextOnlinePaymentStatus(
  current: OnlinePaymentStatus,
  reported: OnlinePaymentStatus,
): { status: OnlinePaymentStatus; changed: boolean } {
  if (current === reported || current === 'succeeded') return { status: current, changed: false };
  if (reported === 'pending') return { status: current, changed: false };
  if (current === 'pending' || reported === 'succeeded') {
    return { status: reported, changed: true };
  }
  return { status: current, changed: false };
}

/**
 * How much of money received online can be applied to the invoice. Nothing is applied to an
 * invoice that is no longer issued (voided meanwhile), and never more than what is still owed,
 * for example when the office recorded a cash payment while the customer paid online. What
 * cannot be applied stays on the attempt as unallocated, for the office to refund.
 */
export function allocateOnlinePayment(input: {
  amountMinor: bigint;
  invoiceIssued: boolean;
  openBalanceMinor: bigint;
}): { allocatedMinor: bigint; unallocatedMinor: bigint } {
  const open = input.invoiceIssued && input.openBalanceMinor > 0n ? input.openBalanceMinor : 0n;
  const allocatedMinor = input.amountMinor < open ? input.amountMinor : open;
  return { allocatedMinor, unallocatedMinor: input.amountMinor - allocatedMinor };
}

/** PRD 7.4 allocation state of an attempt that succeeded. */
export function onlinePaymentAllocation(
  amountMinor: bigint,
  allocatedMinor: bigint,
): 'unallocated' | 'partially_allocated' | 'allocated' {
  if (allocatedMinor <= 0n) return 'unallocated';
  return allocatedMinor >= amountMinor ? 'allocated' : 'partially_allocated';
}
