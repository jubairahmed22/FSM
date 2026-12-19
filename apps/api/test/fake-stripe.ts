import { randomBytes } from 'node:crypto';
import Stripe from 'stripe';

/**
 * A stand-in for the Stripe API, served through the SDK's own fetch transport, so the Stripe
 * adapter is tested end to end (request building, headers, parsing, errors) without the network.
 * It implements only what the adapter calls.
 */
export interface FakeCall {
  method: string;
  path: string;
  /** Stripe-Account header: which connected account the call acts on. */
  account: string | null;
  idempotencyKey: string | null;
  apiVersion: string | null;
  /** v1: form fields by their bracketed names; v2: the JSON body. */
  form: Record<string, string>;
  json: Record<string, unknown> | null;
}

interface FakeSession {
  id: string;
  account: string;
  url: string;
  status: 'open' | 'complete' | 'expired';
  payment_status: 'paid' | 'unpaid' | 'no_payment_required';
  intentStatus: string;
  failure: string | null;
  amount: number;
  currency: string;
  disputed: boolean;
  wallet: string | null;
}

export interface FakeRefund {
  id: string;
  account: string;
  payment_intent: string;
  amount: number;
  status: 'pending' | 'succeeded' | 'failed' | 'canceled' | 'requires_action';
  failure_reason: string | null;
  metadata: Record<string, string>;
}

export class FakeStripe {
  readonly calls: FakeCall[] = [];
  readonly accounts = new Map<
    string,
    { cardStatus: string; waitingOnUser: number; country: string; display: string }
  >();
  readonly sessions = new Map<string, FakeSession>();
  /** Make the next checkout creation fail with this HTTP status. */
  failNextCheckout: number | null = null;
  readonly refunds = new Map<string, FakeRefund>();
  private readonly refundKeys = new Map<string, string>();
  /** The status new refunds start in (Stripe: card refunds usually succeed at once). */
  nextRefundStatus: FakeRefund['status'] = 'succeeded';
  /** Answer refund creation with a server error this many times (Stripe not answering). */
  failRefunds = 0;
  /** Refuse the next refund with this Stripe error code, e.g. `balance_insufficient`. */
  refuseNextRefund: string | null = null;

  /** Passed to the adapter as its transport (typed loosely: the SDK does not export the type). */
  readonly httpClient: unknown = Stripe.createFetchHttpClient((async (
    input: string | URL,
    init: RequestInit = {},
  ) => this.handle(String(input), init)) as typeof fetch);

  private handle(url: string, init: RequestInit): Response {
    const { pathname } = new URL(url);
    const headers = new Headers(init.headers);
    const raw = typeof init.body === 'string' ? init.body : '';
    const isJson = (headers.get('content-type') ?? '').includes('json');
    const call: FakeCall = {
      method: (init.method ?? 'GET').toUpperCase(),
      path: pathname,
      account: headers.get('stripe-account'),
      idempotencyKey: headers.get('idempotency-key'),
      apiVersion: headers.get('stripe-version'),
      form: isJson || !raw ? {} : Object.fromEntries(new URLSearchParams(raw)),
      json: isJson && raw ? (JSON.parse(raw) as Record<string, unknown>) : null,
    };
    this.calls.push(call);

    if (call.method === 'POST' && pathname === '/v2/core/accounts') {
      const id = `acct_${randomBytes(8).toString('hex')}`;
      const body = call.json as {
        display_name: string;
        identity: { country: string };
      };
      this.accounts.set(id, {
        cardStatus: 'pending',
        waitingOnUser: 3,
        country: body.identity.country,
        display: body.display_name,
      });
      return json({ id, object: 'v2.core.account', display_name: body.display_name });
    }
    if (call.method === 'POST' && pathname === '/v2/core/account_links') {
      const account = (call.json as { account: string }).account;
      return json({
        object: 'v2.core.account_link',
        account,
        url: `https://connect.stripe.com/setup/c/${account}/${randomBytes(6).toString('hex')}`,
        expires_at: new Date(Date.now() + 300_000).toISOString(),
      });
    }
    const accountMatch = /^\/v2\/core\/accounts\/(acct_\w+)$/.exec(pathname);
    if (call.method === 'GET' && accountMatch) {
      const account = this.accounts.get(accountMatch[1]!);
      if (!account) return error(404, 'invalid_request_error', 'No such account');
      return json({
        id: accountMatch[1],
        object: 'v2.core.account',
        configuration: {
          merchant: { capabilities: { card_payments: { status: account.cardStatus } } },
        },
        requirements: {
          entries: Array.from({ length: account.waitingOnUser }, (_, i) => ({
            awaiting_action_from: 'user',
            description: `Detail ${i + 1}`,
          })),
        },
      });
    }
    if (call.method === 'POST' && pathname === '/v1/checkout/sessions') {
      if (this.failNextCheckout) {
        const status = this.failNextCheckout;
        this.failNextCheckout = null;
        return error(status, 'invalid_request_error', 'Simulated refusal');
      }
      const id = `cs_test_${randomBytes(10).toString('hex')}`;
      const session: FakeSession = {
        id,
        account: call.account ?? '',
        url: `https://checkout.stripe.com/c/pay/${id}`,
        status: 'open',
        payment_status: 'unpaid',
        intentStatus: 'requires_payment_method',
        failure: null,
        amount: Number(call.form['line_items[0][price_data][unit_amount]']),
        currency: call.form['line_items[0][price_data][currency]'] ?? '',
        disputed: false,
        wallet: null,
      };
      this.sessions.set(id, session);
      return json(this.sessionBody(session));
    }
    const sessionMatch = /^\/v1\/checkout\/sessions\/(cs_\w+)$/.exec(pathname);
    if (call.method === 'GET' && sessionMatch) {
      const session = this.sessions.get(sessionMatch[1]!);
      // Sessions live on the connected account: another account cannot see them.
      if (!session || session.account !== call.account) {
        return error(404, 'invalid_request_error', 'No such checkout.session');
      }
      return json(this.sessionBody(session));
    }
    if (call.method === 'POST' && pathname === '/v1/refunds') {
      if (this.failRefunds > 0) {
        this.failRefunds -= 1;
        return error(500, 'api_error', 'Simulated outage');
      }
      const key = `${call.account}:${call.idempotencyKey}`;
      const replay = this.refundKeys.get(key);
      if (replay) return json(this.refundBody(this.refunds.get(replay)!));
      const session = [...this.sessions.values()].find(
        (x) => `pi_${x.id.slice(8)}` === call.form.payment_intent && x.account === call.account,
      );
      if (!session) return error(404, 'invalid_request_error', 'No such payment_intent');
      if (this.refuseNextRefund) {
        const code = this.refuseNextRefund;
        this.refuseNextRefund = null;
        return error(400, 'invalid_request_error', `Simulated ${code}`, code);
      }
      if (session.disputed) {
        return error(400, 'invalid_request_error', 'Charge has been disputed', 'charge_disputed');
      }
      const amount = Number(call.form.amount);
      const already = [...this.refunds.values()]
        .filter((r) => r.payment_intent === call.form.payment_intent && r.status !== 'failed')
        .reduce((sum, r) => sum + r.amount, 0);
      if (already + amount > session.amount) {
        return error(400, 'invalid_request_error', 'Refund too large', 'amount_too_large');
      }
      const metadata: Record<string, string> = {};
      for (const [k, v] of Object.entries(call.form)) {
        const m = /^metadata\[(\w+)\]$/.exec(k);
        if (m) metadata[m[1]!] = v;
      }
      const refund: FakeRefund = {
        id: `re_${randomBytes(10).toString('hex')}`,
        account: call.account ?? '',
        payment_intent: call.form.payment_intent!,
        amount,
        status: this.nextRefundStatus,
        failure_reason: null,
        metadata,
      };
      this.refunds.set(refund.id, refund);
      this.refundKeys.set(key, refund.id);
      return json(this.refundBody(refund));
    }
    const refundMatch = /^\/v1\/refunds\/(re_\w+)$/.exec(pathname);
    if (call.method === 'GET' && refundMatch) {
      const refund = this.refunds.get(refundMatch[1]!);
      if (!refund || refund.account !== call.account) {
        return error(404, 'invalid_request_error', 'No such refund');
      }
      return json(this.refundBody(refund));
    }
    return error(404, 'invalid_request_error', `Unrecognized request URL (${pathname})`);
  }

  /** What Stripe would say once the customer paid (or a bank debit cleared). */
  pay(id: string) {
    const s = this.sessions.get(id)!;
    Object.assign(s, { status: 'complete', payment_status: 'paid', intentStatus: 'succeeded' });
  }

  sessionBody(s: FakeSession) {
    return {
      id: s.id,
      object: 'checkout.session',
      url: s.url,
      status: s.status,
      payment_status: s.payment_status,
      amount_total: s.amount,
      currency: s.currency,
      payment_intent: {
        id: `pi_${s.id.slice(8)}`,
        object: 'payment_intent',
        status: s.intentStatus,
        last_payment_error: s.failure ? { message: s.failure } : null,
        latest_charge:
          s.payment_status === 'paid'
            ? {
                id: `ch_${s.id.slice(8)}`,
                object: 'charge',
                disputed: s.disputed,
                payment_method_details: {
                  type: 'card',
                  card: {
                    brand: 'visa',
                    last4: '4242',
                    wallet: s.wallet ? { type: s.wallet } : null,
                  },
                },
              }
            : null,
      },
    };
  }

  /** Stripe settles (or fails) a refund later, as it does for some cards and bank debits. */
  settleRefund(id: string, status: FakeRefund['status'], failureReason: string | null = null) {
    Object.assign(this.refunds.get(id)!, { status, failure_reason: failureReason });
  }

  refundBody(r: FakeRefund) {
    return {
      id: r.id,
      object: 'refund',
      amount: r.amount,
      payment_intent: r.payment_intent,
      status: r.status,
      failure_reason: r.failure_reason,
      metadata: r.metadata,
    };
  }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'request-id': 'req_fake' },
  });
}

function error(status: number, type: string, message: string, code?: string) {
  return json({ error: { type, message, ...(code ? { code } : {}) } }, status);
}

/** A signed Connect event for a checkout session, as Stripe would send it. */
export function stripeEvent(
  secret: string,
  type: string,
  session: Record<string, unknown>,
  account: string | null,
  options: { id?: string; timestamp?: number } = {},
) {
  const payload = JSON.stringify({
    id: options.id ?? `evt_${randomBytes(10).toString('hex')}`,
    object: 'event',
    type,
    account: account ?? undefined,
    api_version: '2026-12-16.endive',
    created: Math.floor(Date.now() / 1000),
    data: { object: session },
  });
  const header = new Stripe('sk_test_signing').webhooks.generateTestHeaderString({
    payload,
    secret,
    ...(options.timestamp ? { timestamp: options.timestamp } : {}),
  });
  return { payload, header };
}
