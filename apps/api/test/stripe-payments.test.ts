import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PAYMENT_ACCOUNT_STATUSES as DB_ACCOUNT_STATUSES } from '@fsm/database';
import { PAYMENT_ACCOUNT_STATUSES } from '@fsm/domain';
import { loadConfig } from '../src/config.js';
import {
  accountState,
  eventState,
  sessionState,
  STRIPE_API_VERSION,
  STRIPE_INTEGRATION_IDENTIFIER,
} from '../src/modules/payments/stripe-provider.js';
import { FakeStripe, stripeEvent } from './fake-stripe.js';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

const WEBHOOK_SECRET = 'whsec_testsecretfortheconnectendpoint';

describe('[FIN-006] [CUS-003] D-4 Stripe: connected accounts, Checkout and signed events', () => {
  let app: INestApplication;
  let sql: pg.Client;
  const fake = new FakeStripe();
  const { ownerWithOrg } = fixtures(
    () => app,
    () => sql,
  );
  const anonymous = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp({
      config: {
        paymentProvider: 'stripe',
        stripe: {
          secretKey: 'rk_test_fake',
          webhookSecret: WEBHOOK_SECRET,
          httpClient: fake.httpClient,
        },
      },
    });
    sql = new pg.Client({ connectionString: inject('databaseUrls').migrator });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.end();
    await app.close();
  });

  async function enableOnlinePayments(owner: Awaited<ReturnType<typeof ownerWithOrg>>) {
    const h = { 'X-Organization-Id': owner.organizationId };
    const current = (await owner.agent.get('/api/v1/settings/business').set(h).expect(200)).body;
    const {
      updatedAt: _u,
      nextDocumentNumbers: _n,
      logoUrl: _l,
      paymentProvider: _p,
      organization,
      ...rest
    } = current;
    const { slug: _s, ...org } = organization;
    await owner.agent
      .put('/api/v1/settings/business')
      .set(h)
      .send({ ...rest, organization: org, onlinePayments: true })
      .expect(200);
  }

  /** A business with online payments on and an issued invoice for 100.00. */
  async function business(options: { connect?: 'ready' | 'pending' | false } = {}) {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    await enableOnlinePayments(owner);
    let account: string | null = null;
    if (options.connect !== false) {
      await owner.agent.post('/api/v1/payment-account/onboarding').set(h).expect(200);
      account = (
        await sql.query(
          `select external_account_id from payment_accounts where organization_id = $1`,
          [owner.organizationId],
        )
      ).rows[0].external_account_id;
      if (options.connect !== 'pending') {
        Object.assign(fake.accounts.get(account!)!, { cardStatus: 'active', waitingOnUser: 0 });
        await owner.agent.post('/api/v1/payment-account/refresh').set(h).expect(200);
      }
    }
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Sam', lastName: 'Stripe' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '1 Wallet Way', city: 'York', countryCode: 'GB' })
        .expect(201)
    ).body;
    const draft = (
      await owner.agent
        .post('/api/v1/invoices')
        .set(h)
        .send({
          customerId: customer.id,
          serviceLocationId: location.id,
          title: 'Gutter repair',
          lines: [
            {
              itemType: 'service',
              name: 'Labour',
              quantity: '2',
              unitPrice: '50',
              taxTreatment: 'exempt',
            },
          ],
        })
        .expect(201)
    ).body;
    const at = `/api/v1/invoices/${draft.id}`;
    const shared = (
      await owner.agent.post(`${at}/issue`).set(h).send({ version: draft.version }).expect(200)
    ).body;
    const token = (shared.customerUrl as string).split('#')[1]!;
    return {
      owner,
      h,
      at,
      token,
      account,
      start: () => anonymous().post('/api/v1/public/invoices/pay').send({ token }),
      status: (paymentId: string) =>
        anonymous().post('/api/v1/public/invoices/payment-status').send({ token, paymentId }),
      view: () => anonymous().post('/api/v1/public/invoices/view').send({ token }),
      invoice: async () => (await owner.agent.get(at).set(h).expect(200)).body,
    };
  }

  const deliver = (e: { payload: string; header: string }) =>
    anonymous()
      .post('/api/v1/webhooks/provider/stripe')
      .set({ 'content-type': 'application/json', 'stripe-signature': e.header })
      .send(e.payload);

  const sessionId = (checkoutUrl: string) => checkoutUrl.split('/').pop()!;

  it('keeps the database list of account statuses in step with the domain', () => {
    expect([...DB_ACCOUNT_STATUSES]).toEqual([...PAYMENT_ACCOUNT_STATUSES]);
  });

  it('connects each business’s own Stripe account through hosted onboarding, once', async () => {
    const t = await business({ connect: false });
    const before = (await t.owner.agent.get('/api/v1/payment-account').set(t.h).expect(200)).body;
    expect(before).toEqual({
      provider: 'stripe',
      required: true,
      connected: false,
      status: null,
      detail: '',
      checkedAt: null,
    });
    // Not connected: customers are not offered online payment, and cannot start one.
    expect((await t.view().expect(200)).body.canPayOnline).toBe(false);
    expect((await t.start().expect(409)).body.code).toBe('online_payments_unavailable');

    const first = (
      await t.owner.agent.post('/api/v1/payment-account/onboarding').set(t.h).expect(200)
    ).body;
    expect(first.url).toMatch(/^https:\/\/connect\.stripe\.com\/setup\//);
    const create = fake.calls.filter((c) => c.path === '/v2/core/accounts').at(-1)!;
    // SaaS model: full Dashboard, Stripe collects fees and owns losses, card payments requested.
    expect(create.json).toMatchObject({
      dashboard: 'full',
      defaults: { responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' } },
      configuration: { merchant: { capabilities: { card_payments: { requested: true } } } },
      identity: { country: 'gb' },
    });
    expect(create.apiVersion).toBe(STRIPE_API_VERSION);
    const link = fake.calls.filter((c) => c.path === '/v2/core/account_links').at(-1)!;
    expect(link.json).toMatchObject({
      use_case: {
        type: 'account_onboarding',
        account_onboarding: {
          return_url: expect.stringContaining('/app/settings/business?payments=return'),
          refresh_url: expect.stringContaining('/app/settings/business?payments=refresh'),
        },
      },
    });

    // A second click (or an expired link) makes a new link for the same account.
    const creates = fake.calls.filter((c) => c.path === '/v2/core/accounts').length;
    await t.owner.agent.post('/api/v1/payment-account/onboarding').set(t.h).expect(200);
    expect(fake.calls.filter((c) => c.path === '/v2/core/accounts').length).toBe(creates);

    const pending = (
      await t.owner.agent.post('/api/v1/payment-account/refresh').set(t.h).expect(200)
    ).body;
    expect(pending).toMatchObject({
      connected: true,
      status: 'onboarding',
      detail: 'Stripe needs 3 more details from you.',
    });
    expect((await t.start().expect(409)).body.code).toBe('online_payments_unavailable');

    const id = (link.json as { account: string }).account;
    Object.assign(fake.accounts.get(id)!, { cardStatus: 'active', waitingOnUser: 0 });
    const ready = (await t.owner.agent.post('/api/v1/payment-account/refresh').set(t.h).expect(200))
      .body;
    expect(ready).toMatchObject({ status: 'ready', detail: '' });
    expect((await t.view().expect(200)).body.canPayOnline).toBe(true);

    const audit = await sql.query(
      `select action, metadata from audit_events where organization_id = $1 and action like 'payment_account.%' order by occurred_at`,
      [t.owner.organizationId],
    );
    expect(audit.rows.map((r) => r.action)).toEqual([
      'payment_account.connected',
      'payment_account.status_changed',
    ]);
    expect(audit.rows[1].metadata).toMatchObject({ from: 'onboarding', to: 'ready' });
  });

  it('only owners and admins manage the payment account', async () => {
    const t = await business({ connect: false });
    const tech = await t.owner.addMember('technician');
    await tech.agent.post('/api/v1/payment-account/onboarding').set(t.h).expect(403);
    await tech.agent.get('/api/v1/payment-account').set(t.h).expect(403);
  });

  it('opens Checkout on the business’s account with every payment method it has turned on', async () => {
    const t = await business();
    const started = (await t.start().expect(201)).body;
    expect(started.checkoutUrl).toMatch(/^https:\/\/checkout\.stripe\.com\/c\/pay\/cs_test_/);
    const call = fake.calls.filter((c) => c.path === '/v1/checkout/sessions').at(-1)!;
    // Direct charge: the session lives on the connected account.
    expect(call.account).toBe(t.account);
    expect(call.idempotencyKey).toBe(`checkout-${started.paymentId}`);
    expect(call.form).toMatchObject({
      mode: 'payment',
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': 'gbp',
      'line_items[0][price_data][unit_amount]': '10000',
      client_reference_id: started.paymentId,
      'metadata[fsm_online_payment_id]': started.paymentId,
      integration_identifier: STRIPE_INTEGRATION_IDENTIFIER,
    });
    expect(call.form.success_url).toContain(`/portal/invoice?payment=${started.paymentId}`);
    // Dynamic payment methods: cards, Apple Pay, Google Pay, Link, bank debits, … as enabled in
    // the business's Stripe Dashboard. The integration never narrows them.
    expect(Object.keys(call.form).some((k) => k.startsWith('payment_method_types'))).toBe(false);

    const row = await sql.query(
      `select provider, provider_account, provider_reference from online_payments where id = $1`,
      [started.paymentId],
    );
    expect(row.rows[0]).toEqual({
      provider: 'stripe',
      provider_account: t.account,
      provider_reference: sessionId(started.checkoutUrl),
    });
  });

  it('records the payment once from a signed Connect event, however often it is delivered', async () => {
    const t = await business();
    const started = (await t.start().expect(201)).body;
    const id = sessionId(started.checkoutUrl);
    fake.pay(id);
    const event = stripeEvent(
      WEBHOOK_SECRET,
      'checkout.session.completed',
      fake.sessionBody(fake.sessions.get(id)!),
      t.account,
    );
    await deliver(event).expect(200);
    await deliver(event).expect(200);
    const inv = await t.invoice();
    expect(inv).toMatchObject({ status: 'paid', paid: '100.00', balance: '0.00' });
    expect(inv.payments).toHaveLength(1);
    expect(inv.payments[0].notes).toBe('Paid online (Stripe)');
    expect((await t.view().expect(200)).body.canPayOnline).toBe(false);
  });

  it('refuses unsigned, tampered, stale and wrongly signed events', async () => {
    const t = await business();
    const started = (await t.start().expect(201)).body;
    const id = sessionId(started.checkoutUrl);
    fake.pay(id);
    const body = fake.sessionBody(fake.sessions.get(id)!);
    const good = stripeEvent(WEBHOOK_SECRET, 'checkout.session.completed', body, t.account);

    await anonymous()
      .post('/api/v1/webhooks/provider/stripe')
      .set('content-type', 'application/json')
      .send(good.payload)
      .expect(400);
    await deliver({
      payload: good.payload.replace('"paid"', '"PAID"'),
      header: good.header,
    }).expect(400);
    const stale = stripeEvent(WEBHOOK_SECRET, 'checkout.session.completed', body, t.account, {
      timestamp: Math.floor(Date.now() / 1000) - 3600,
    });
    expect((await deliver(stale).expect(400)).body.code).toBe('invalid_signature');
    const forged = stripeEvent('whsec_somebodyelse', 'checkout.session.completed', body, t.account);
    await deliver(forged).expect(400);
    expect((await t.invoice()).paid).toBe('0.00');
  });

  it('ignores an event about this checkout that comes from another Stripe account', async () => {
    const t = await business();
    const started = (await t.start().expect(201)).body;
    const id = sessionId(started.checkoutUrl);
    fake.pay(id);
    const body = fake.sessionBody(fake.sessions.get(id)!);
    await deliver(
      stripeEvent(WEBHOOK_SECRET, 'checkout.session.completed', body, 'acct_someoneelse'),
    ).expect(200);
    expect((await t.invoice()).paid).toBe('0.00');
    const events = await sql.query(
      `select count(*)::int as n from payment_provider_events where online_payment_id = $1`,
      [started.paymentId],
    );
    expect(events.rows[0].n).toBe(0);
  });

  it('waits for a bank debit to clear, and records a failed one as failed', async () => {
    const t = await business();
    const first = (await t.start().expect(201)).body;
    const id = sessionId(first.checkoutUrl);
    const session = fake.sessions.get(id)!;
    Object.assign(session, {
      status: 'complete',
      payment_status: 'unpaid',
      intentStatus: 'processing',
    });
    await deliver(
      stripeEvent(
        WEBHOOK_SECRET,
        'checkout.session.completed',
        fake.sessionBody(session),
        t.account,
      ),
    ).expect(200);
    expect((await t.status(first.paymentId).expect(200)).body).toMatchObject({
      status: 'pending',
      invoiceStatus: 'issued',
    });
    await deliver(
      stripeEvent(
        WEBHOOK_SECRET,
        'checkout.session.async_payment_failed',
        fake.sessionBody(session),
        t.account,
      ),
    ).expect(200);
    const failed = (await t.owner.agent.get(`${t.at}/online-payments`).set(t.h).expect(200)).body
      .items[0];
    expect(failed).toMatchObject({
      status: 'failed',
      failureReason: 'The bank payment did not go through',
    });

    // The customer tries again; this debit clears.
    const second = (await t.start().expect(201)).body;
    expect(second.paymentId).not.toBe(first.paymentId);
    const next = fake.sessions.get(sessionId(second.checkoutUrl))!;
    fake.pay(next.id);
    await deliver(
      stripeEvent(
        WEBHOOK_SECRET,
        'checkout.session.async_payment_succeeded',
        fake.sessionBody(next),
        t.account,
      ),
    ).expect(200);
    expect((await t.invoice()).status).toBe('paid');
  });

  it('asks Stripe on the business’s account when the event is lost', async () => {
    const t = await business();
    const started = (await t.start().expect(201)).body;
    fake.pay(sessionId(started.checkoutUrl));
    expect((await t.status(started.paymentId).expect(200)).body).toMatchObject({
      status: 'succeeded',
      invoiceStatus: 'paid',
    });
    const query = fake.calls
      .filter((c) => c.method === 'GET' && c.path.startsWith('/v1/checkout/sessions/'))
      .at(-1)!;
    expect(query.account).toBe(t.account);
  });

  it('stops offering payment when Stripe restricts the account', async () => {
    const t = await business();
    Object.assign(fake.accounts.get(t.account!)!, { cardStatus: 'restricted', waitingOnUser: 1 });
    // The stored answer is old, so the next payment asks Stripe again first.
    await sql.query(
      `update payment_accounts set checked_at = now() - interval '1 hour' where organization_id = $1`,
      [t.owner.organizationId],
    );
    expect((await t.start().expect(409)).body.code).toBe('online_payments_unavailable');
    const account = (await t.owner.agent.get('/api/v1/payment-account').set(t.h).expect(200)).body;
    expect(account).toMatchObject({
      status: 'restricted',
      detail: 'Stripe needs 1 more detail from you.',
    });
    expect((await t.view().expect(200)).body.canPayOnline).toBe(false);
  });

  it('says try again when Stripe refuses to open a checkout, and records nothing', async () => {
    const t = await business();
    fake.failNextCheckout = 400;
    expect((await t.start().expect(503)).body.code).toBe('payment_provider_unavailable');
    expect(
      (await t.owner.agent.get(`${t.at}/online-payments`).set(t.h).expect(200)).body.items,
    ).toHaveLength(0);
  });

  it('keeps each business’s accounts and payments to itself', async () => {
    const a = await business();
    const b = await business({ connect: false });
    const view = (await b.owner.agent.get('/api/v1/payment-account').set(b.h).expect(200)).body;
    expect(view.connected).toBe(false);
    await b.owner.agent.get(`${a.at}/online-payments`).set(b.h).expect(404);
  });

  it('maps Stripe’s answers onto payment and account states', () => {
    const event = (type: string, object: Record<string, unknown>) =>
      ({ type, data: { object } }) as never;
    expect(eventState(event('checkout.session.completed', { payment_status: 'paid' }))).toEqual({
      status: 'succeeded',
    });
    expect(eventState(event('checkout.session.completed', { payment_status: 'unpaid' }))).toEqual({
      status: 'pending',
    });
    expect(eventState(event('checkout.session.expired', {}))).toEqual({ status: 'expired' });
    expect(eventState(event('payment_intent.created', {}))).toBeNull();

    expect(sessionState({ payment_status: 'no_payment_required' } as never).status).toBe(
      'succeeded',
    );
    expect(sessionState({ payment_status: 'unpaid', status: 'expired' } as never).status).toBe(
      'expired',
    );
    expect(
      sessionState({
        payment_status: 'unpaid',
        status: 'complete',
        payment_intent: { status: 'canceled', last_payment_error: { message: 'Declined' } },
      } as never),
    ).toEqual({ status: 'failed', failureReason: 'Declined' });
    expect(sessionState({ payment_status: 'unpaid', status: 'open' } as never).status).toBe(
      'pending',
    );

    const acct = (status: string | undefined, waiting = 0) =>
      ({
        configuration: { merchant: { capabilities: { card_payments: { status } } } },
        requirements: {
          entries: Array.from({ length: waiting }, () => ({ awaiting_action_from: 'user' })),
        },
      }) as never;
    expect(accountState(acct('active'))).toEqual({ status: 'ready', detail: '' });
    expect(accountState(acct('pending'))).toEqual({
      status: 'onboarding',
      detail: 'Stripe is checking your details.',
    });
    expect(accountState(acct('rejected')).status).toBe('restricted');
    expect(accountState(acct(undefined, 2)).detail).toBe('Stripe needs 2 more details from you.');
  });

  it('needs both Stripe secrets, in Stripe’s formats, to start with Stripe', () => {
    const base = { NODE_ENV: 'test', PAYMENT_PROVIDER: 'stripe' };
    expect(() => loadConfig(base)).toThrow(/STRIPE_SECRET_KEY/);
    expect(() =>
      loadConfig({ ...base, STRIPE_SECRET_KEY: 'rk_test_abc', STRIPE_WEBHOOK_SECRET: 'nope' }),
    ).toThrow(/STRIPE_WEBHOOK_SECRET/);
    expect(() =>
      loadConfig({ ...base, STRIPE_SECRET_KEY: 'pk_test_abc', STRIPE_WEBHOOK_SECRET: 'whsec_a' }),
    ).toThrow(/STRIPE_SECRET_KEY/);
    const ok = loadConfig({
      ...base,
      STRIPE_SECRET_KEY: 'rk_live_abc',
      STRIPE_WEBHOOK_SECRET: 'whsec_abc',
    });
    expect(ok.paymentProvider).toBe('stripe');
    expect(ok.stripe).toEqual({ secretKey: 'rk_live_abc', webhookSecret: 'whsec_abc' });
  });
});
