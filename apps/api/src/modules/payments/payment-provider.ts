import type { OnlinePaymentStatus, PaymentProviderName } from '@fsm/domain';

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
}

export interface ProviderPaymentState {
  status: OnlinePaymentStatus;
  failureReason?: string;
}

/** A provider event whose signature was verified. */
export interface VerifiedProviderEvent extends ProviderPaymentState {
  /** The provider's id for this event; a redelivery carries the same id. */
  id: string;
  type: string;
  /** The provider's id for the payment, as returned by createCheckout. */
  reference: string;
}

/**
 * FIN-006 (PRD 9.4): what the app needs from any payment provider. A concrete provider is added
 * once D-4 is made; the rest of the payment flow does not change.
 */
export interface PaymentProviderAdapter {
  readonly name: PaymentProviderName;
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
  fetchStatus(reference: string): Promise<ProviderPaymentState>;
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
