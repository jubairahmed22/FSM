import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { OnlinePaymentStatus } from '@fsm/domain';
import {
  type CheckoutRequest,
  type PaymentProviderAdapter,
  type ProviderPaymentDetails,
  type ProviderPaymentState,
  type ProviderRefundState,
  ProviderRefusedError,
  ProviderSignatureError,
  type RefundRequest,
  type VerifiedProviderEvent,
} from './payment-provider.js';

/** Header carrying `t=<unix seconds>,v1=<hex HMAC-SHA256 of "t.body">`. */
export const SANDBOX_SIGNATURE_HEADER = 'x-sandbox-signature';
/** Events older or newer than this are refused, so a captured request cannot be replayed later. */
export const SANDBOX_SIGNATURE_TOLERANCE_SECONDS = 300;

export interface SandboxSession {
  reference: string;
  amountMinor: bigint;
  currency: string;
  description: string;
  returnUrl: string;
  status: OnlinePaymentStatus;
  failureReason: string;
}

export function signSandboxPayload(secret: string, body: string, timestamp: number): string {
  const mac = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return `t=${timestamp},v1=${mac}`;
}

/**
 * A simulated payment provider for development and tests (never production: see config). It
 * keeps its "provider-side" sessions in memory and signs its events like a real provider would,
 * so the webhook, deduplication and reconciliation paths run for real.
 */
export class SandboxPaymentProvider implements PaymentProviderAdapter {
  readonly name = 'sandbox' as const;
  private readonly sessions = new Map<string, SandboxSession>();
  private readonly byKey = new Map<string, string>();
  private readonly refunds = new Map<string, ProviderRefundState & { reference: string }>();
  private readonly refundsByKey = new Map<string, string>();
  /** Tests and development: how the next refund turns out. Settles at once by default. */
  nextRefund: 'succeeded' | 'pending' | 'refused' = 'succeeded';

  constructor(
    private readonly secret: string,
    private readonly publicUrl: string,
  ) {}

  createCheckout(request: CheckoutRequest) {
    const existing = this.byKey.get(request.idempotencyKey);
    const reference = existing ?? `sbx_${randomBytes(12).toString('hex')}`;
    if (!existing) {
      this.byKey.set(request.idempotencyKey, reference);
      this.sessions.set(reference, {
        reference,
        amountMinor: request.amountMinor,
        currency: request.currency,
        description: request.description,
        returnUrl: request.returnUrl,
        status: 'pending',
        failureReason: '',
      });
    }
    return Promise.resolve({
      reference,
      checkoutUrl: `${this.publicUrl.replace(/\/$/, '')}/sandbox-checkout#${reference}`,
    });
  }

  session(reference: string): SandboxSession | undefined {
    return this.sessions.get(reference);
  }

  /** The customer pays, is declined or gives up on the sandbox page. */
  complete(reference: string, outcome: 'succeeded' | 'failed' | 'cancelled'): SandboxSession {
    const session = this.sessions.get(reference);
    if (!session) throw new Error('Unknown sandbox session');
    session.status = outcome;
    session.failureReason = outcome === 'failed' ? 'Card declined (sandbox)' : '';
    return session;
  }

  /** A signed event for a session, as the provider would POST it. */
  signedEvent(
    reference: string,
    options: { eventId?: string; timestamp?: number } = {},
  ): { body: string; headers: Record<string, string> } {
    const session = this.sessions.get(reference);
    if (!session) throw new Error('Unknown sandbox session');
    const body = JSON.stringify({
      id: options.eventId ?? `evt_${randomBytes(12).toString('hex')}`,
      type: `payment.${session.status}`,
      data: {
        reference,
        status: session.status,
        failureReason: session.failureReason,
      },
    });
    const timestamp = options.timestamp ?? Math.floor(Date.now() / 1000);
    return {
      body,
      headers: {
        'content-type': 'application/json',
        [SANDBOX_SIGNATURE_HEADER]: signSandboxPayload(this.secret, body, timestamp),
      },
    };
  }

  verifyEvent(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): VerifiedProviderEvent | null {
    const header = headers[SANDBOX_SIGNATURE_HEADER];
    const value = Array.isArray(header) ? header[0] : header;
    const match = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(value ?? '');
    if (!match) throw new ProviderSignatureError('Missing or malformed signature');
    const timestamp = Number(match[1]);
    if (Math.abs(Date.now() / 1000 - timestamp) > SANDBOX_SIGNATURE_TOLERANCE_SECONDS) {
      throw new ProviderSignatureError('The signature timestamp is too old or in the future');
    }
    const expected = createHmac('sha256', this.secret)
      .update(`${timestamp}.`)
      .update(rawBody)
      .digest();
    const given = Buffer.from(match[2]!, 'hex');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw new ProviderSignatureError();
    }
    let event: unknown;
    try {
      event = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new ProviderSignatureError('The signed body is not JSON');
    }
    const e = event as {
      id?: unknown;
      type?: unknown;
      data?: { reference?: unknown; status?: unknown; failureReason?: unknown };
    };
    const statuses = ['pending', 'succeeded', 'failed', 'cancelled', 'expired'];
    if (
      typeof e.id !== 'string' ||
      typeof e.type !== 'string' ||
      typeof e.data?.reference !== 'string' ||
      typeof e.data.status !== 'string' ||
      !statuses.includes(e.data.status)
    ) {
      return null;
    }
    return {
      object: 'checkout',
      id: e.id,
      type: e.type,
      reference: e.data.reference,
      account: null,
      status: e.data.status as OnlinePaymentStatus,
      failureReason: typeof e.data.failureReason === 'string' ? e.data.failureReason : '',
    };
  }

  fetchStatus(reference: string): Promise<ProviderPaymentState> {
    const session = this.sessions.get(reference);
    return Promise.resolve(
      session
        ? { status: session.status, failureReason: session.failureReason }
        : { status: 'expired', failureReason: 'The provider has no record of this payment' },
    );
  }

  refund(request: RefundRequest): Promise<ProviderRefundState> {
    const existing = this.refundsByKey.get(request.idempotencyKey);
    if (existing) return Promise.resolve(this.refunds.get(existing)!);
    const session = this.sessions.get(request.reference);
    if (!session || session.status !== 'succeeded') {
      return Promise.reject(
        new ProviderRefusedError('The sandbox has no paid checkout to refund.'),
      );
    }
    const outcome = this.nextRefund;
    this.nextRefund = 'succeeded';
    if (outcome === 'refused') {
      return Promise.reject(
        new ProviderRefusedError('The sandbox refused this refund (test outcome).'),
      );
    }
    const refund = {
      id: `sbr_${randomBytes(12).toString('hex')}`,
      reference: request.reference,
      status: outcome,
    } as const;
    this.refunds.set(refund.id, { ...refund });
    this.refundsByKey.set(request.idempotencyKey, refund.id);
    return Promise.resolve({ id: refund.id, status: refund.status });
  }

  /** Tests and development: the provider settles a pending refund. */
  settleRefund(refundId: string, status: 'succeeded' | 'failed') {
    const refund = this.refunds.get(refundId);
    if (!refund) throw new Error('Unknown sandbox refund');
    refund.status = status;
    refund.failureReason = status === 'failed' ? 'The card was closed (sandbox)' : '';
  }

  fetchRefund(refundId: string): Promise<ProviderRefundState> {
    const refund = this.refunds.get(refundId);
    if (!refund) return Promise.reject(new ProviderRefusedError('The sandbox has no such refund.'));
    return Promise.resolve({
      id: refund.id,
      status: refund.status,
      failureReason: refund.failureReason ?? '',
    });
  }

  paymentDetails(reference: string): Promise<ProviderPaymentDetails> {
    return Promise.resolve({
      destination: this.sessions.has(reference) ? 'Sandbox test card ending 4242' : null,
      disputed: false,
    });
  }
}
