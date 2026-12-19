import type {
  OnlinePaymentStatus,
  PaymentAccountStatus,
  PaymentProviderName,
  ProviderRefundStatus,
} from '@fsm/domain';

/** Injection token: the configured adapter, or null when online payments are off. */
export const PAYMENT_PROVIDER = Symbol('PAYMENT_PROVIDER');

export interface CheckoutRequest {
  amountMinor: bigint;
  currency: string;
  /** Shown on the provider's page, e.g. "Invoice INV-0042 from Acme Plumbing". */
  description: string;
  /** Where the provider sends the customer back. Arriving there proves nothing (CUS-003). */
  returnUrl: string;
  /** Same key, same checkout: a retried request does not open a second one. */
  idempotencyKey: string;
  /** The business's own provider account the money goes to, for providers that need one. */
  account: string | null;
  /** Kept with the payment at the provider, to find it from the provider's dashboard. */
  metadata: Record<string, string>;
}

export interface ProviderPaymentState {
  status: OnlinePaymentStatus;
  failureReason?: string;
}

/** A provider event about a checkout, whose signature was verified. */
export interface VerifiedCheckoutEvent extends ProviderPaymentState {
  object: 'checkout';
  /** The provider's id for this event; a redelivery carries the same id. */
  id: string;
  type: string;
  /** The provider's id for the payment, as returned by createCheckout. */
  reference: string;
  /** The business account the event came from, for providers with accounts; must match. */
  account: string | null;
}

/** A provider event about a refund the app asked for, whose signature was verified. */
export interface VerifiedRefundEvent {
  object: 'refund';
  id: string;
  type: string;
  account: string | null;
  refund: ProviderRefundState;
  /** The refund request id the app sent along with the refund, when the provider echoes it. */
  requestId: string | null;
}

export type VerifiedProviderEvent = VerifiedCheckoutEvent | VerifiedRefundEvent;

/** FIN-007: give back part or all of an online payment, to where the money came from. */
export interface RefundRequest {
  /** The checkout the payment was made through, as returned by createCheckout. */
  reference: string;
  account: string | null;
  amountMinor: bigint;
  currency: string;
  /** Same key, same refund: a retried request never refunds twice. */
  idempotencyKey: string;
  metadata: Record<string, string>;
}

export interface ProviderRefundState {
  /** The provider's id for the refund. */
  id: string;
  status: ProviderRefundStatus;
  failureReason?: string;
}

/** What the office sees before confirming a refund of an online payment. */
export interface ProviderPaymentDetails {
  /** Where the money goes back to, e.g. "Visa ending 4242"; null when the provider won't say. */
  destination: string | null;
  /** The customer disputed the payment with their bank: refund through the dispute instead. */
  disputed: boolean;
}

/** The business's own account at the provider (D-4: a Stripe connected account). */
export interface ProviderAccountState {
  status: PaymentAccountStatus;
  /** What the provider still needs, for the office. Empty when ready. */
  detail: string;
}

/**
 * Providers where each business is paid into an account of its own, connected through the
 * provider's hosted onboarding. The app never sees bank or identity details.
 */
export interface ProviderAccounts {
  create(business: { name: string; email: string; country: string }): Promise<string>;
  /** A one-time link to the provider's hosted onboarding (or to update details). */
  onboardingLink(account: string, urls: { refreshUrl: string; returnUrl: string }): Promise<string>;
  status(account: string): Promise<ProviderAccountState>;
}

/**
 * FIN-006 (PRD 9.4): what the app needs from any payment provider. D-4 chose Stripe
 * (stripe-provider.ts); the sandbox stands in for it in development and tests.
 */
export interface PaymentProviderAdapter {
  readonly name: PaymentProviderName;
  /** Present when each business must connect its own provider account before taking payments. */
  readonly accounts?: ProviderAccounts;
  createCheckout(request: CheckoutRequest): Promise<{ reference: string; checkoutUrl: string }>;
  /**
   * Checks the signature over the exact request bytes and parses the event. Throws
   * ProviderSignatureError when it does not verify; returns null for events the app does not
   * use (they are acknowledged and dropped).
   */
  verifyEvent(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): VerifiedProviderEvent | null;
  /** Reconciliation: the provider's own current answer for a payment. */
  fetchStatus(reference: string, account: string | null): Promise<ProviderPaymentState>;
  /**
   * FIN-007: refunds part or all of a payment to where it came from. Throws ProviderRefusedError
   * when the provider says no (e.g. a disputed payment, too little balance) and
   * ProviderUnavailableError when it cannot be reached; retrying with the same key is safe.
   */
  refund(request: RefundRequest): Promise<ProviderRefundState>;
  /** The provider's current answer for a refund it made. */
  fetchRefund(refundId: string, account: string | null): Promise<ProviderRefundState>;
  paymentDetails(reference: string, account: string | null): Promise<ProviderPaymentDetails>;
}

export class ProviderSignatureError extends Error {
  constructor(message = 'The provider signature did not verify') {
    super(message);
    this.name = 'ProviderSignatureError';
  }
}

/** The provider could not be reached or refused; nothing in the app changed. */
export class ProviderUnavailableError extends Error {
  constructor(message = 'The payment provider is not responding') {
    super(message);
    this.name = 'ProviderUnavailableError';
  }
}

/** The provider declined the request; the message says why, in words for the office. */
export class ProviderRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProviderRefusedError';
  }
}
