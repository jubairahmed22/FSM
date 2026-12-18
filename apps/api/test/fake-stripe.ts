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
      },
    };
  }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'request-id': 'req_fake' },
  });
}

function error(status: number, type: string, message: string) {
  return json({ error: { type, message } }, status);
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
