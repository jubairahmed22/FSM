import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  ONLINE_PAYMENT_STATUSES as DB_STATUSES,
  PAYMENT_PROVIDERS as DB_PROVIDERS,
} from '@fsm/database';
import { ONLINE_PAYMENT_STATUSES, PAYMENT_PROVIDERS } from '@fsm/domain';
import { loadConfig } from '../src/config.js';
import { PAYMENT_PROVIDER } from '../src/modules/payments/payment-provider.js';
import {
  SANDBOX_SIGNATURE_HEADER,
  SandboxPaymentProvider,
} from '../src/modules/payments/sandbox-provider.js';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[FIN-006] [CUS-003] online invoice payments through a provider', () => {
  let app: INestApplication;
  let sql: pg.Client;
  const { ownerWithOrg } = fixtures(
    () => app,
    () => sql,
  );
  const anonymous = () => request(app.getHttpServer());
  const sandbox = () => app.get<SandboxPaymentProvider>(PAYMENT_PROVIDER);

  beforeAll(async () => {
    app = await createTestApp();
    sql = new pg.Client({ connectionString: inject('databaseUrls').migrator });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.end();
    await app.close();
  });

  const today = () => new Date().toISOString().slice(0, 10);

  /** Turns online payments on through business settings, as an owner would. */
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
    return (
      await owner.agent
        .put('/api/v1/settings/business')
        .set(h)
        .send({ ...rest, organization: org, onlinePayments: true })
        .expect(200)
    ).body;
  }

  /** An issued invoice for 100.00, its customer token and helpers. */
  async function issued(options: { online?: boolean; email?: string } = {}) {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    if (options.online !== false) await enableOnlinePayments(owner);
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({
          customerType: 'individual',
          firstName: 'Paula',
          lastName: 'Payer',
          ...(options.email ? { email: options.email } : {}),
        })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '9 Card Lane', city: 'York', countryCode: 'GB' })
        .expect(201)
    ).body;
    const draft = (
      await owner.agent
        .post('/api/v1/invoices')
        .set(h)
        .send({
          customerId: customer.id,
          serviceLocationId: location.id,
          title: 'Boiler service',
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
    const start = () => anonymous().post('/api/v1/public/invoices/pay').send({ token });
    const status = (paymentId: string) =>
      anonymous().post('/api/v1/public/invoices/payment-status').send({ token, paymentId });
    const invoice = async () => (await owner.agent.get(at).set(h).expect(200)).body;
    const attempts = async () =>
      (await owner.agent.get(`${at}/online-payments`).set(h).expect(200)).body.items;
    const referenceOf = (checkoutUrl: string) => checkoutUrl.split('#')[1]!;
    return {
      owner,
      h,
      at,
      token,
      invoiceId: draft.id as string,
      start,
      status,
      invoice,
      attempts,
      referenceOf,
    };
  }

  const deliver = (body: string, headers: Record<string, string>, provider = 'sandbox') =>
    anonymous().post(`/api/v1/webhooks/provider/${provider}`).set(headers).send(body);

  it('keeps the database lists in step with the domain', () => {
    expect([...DB_STATUSES]).toEqual([...ONLINE_PAYMENT_STATUSES]);
    expect([...DB_PROVIDERS]).toEqual([...PAYMENT_PROVIDERS]);
  });

  it('shows the configured provider in settings and only offers payment once turned on', async () => {
    const t = await issued({ online: false });
    const settings = (await t.owner.agent.get('/api/v1/settings/business').set(t.h).expect(200))
      .body;
    expect(settings).toMatchObject({ paymentProvider: 'sandbox', onlinePayments: false });

    const view = await anonymous()
      .post('/api/v1/public/invoices/view')
      .send({ token: t.token })
      .expect(200);
    expect(view.body.canPayOnline).toBe(false);
    const refused = await t.start().expect(409);
    expect(refused.body.code).toBe('online_payments_unavailable');

    const saved = await enableOnlinePayments(t.owner);
    expect(saved.onlinePayments).toBe(true);
    const after = await anonymous()
      .post('/api/v1/public/invoices/view')
      .send({ token: t.token })
      .expect(200);
    expect(after.body.canPayOnline).toBe(true);
    const audit = await sql.query(
      `select metadata from audit_events where organization_id = $1 and action = 'organization.settings_updated' order by occurred_at desc limit 1`,
      [t.owner.organizationId],
    );
    expect(JSON.stringify(audit.rows[0]?.metadata ?? {})).toContain('onlinePayments');
  });

  it('does not treat the return from the provider as payment, and confirms with the provider', async () => {
    const t = await issued();
    const started = (await t.start().expect(201)).body;
    expect(started.checkoutUrl).toMatch(/\/sandbox-checkout#sbx_[0-9a-f]+$/);
    // A second click reuses the waiting attempt instead of opening another.
    const again = (await t.start().expect(201)).body;
    expect(again.paymentId).toBe(started.paymentId);

    const reference = t.referenceOf(started.checkoutUrl);
    const page = await anonymous()
      .post('/api/v1/sandbox-payments/view')
      .send({ reference })
      .expect(200);
    expect(page.body).toMatchObject({
      amount: '100.00',
      currency: expect.any(String),
      status: 'pending',
    });
    expect(page.body.description).toContain('Invoice INV-');

    // The customer pays, but the provider's webhook is lost.
    const done = await anonymous()
      .post('/api/v1/sandbox-payments/complete')
      .send({ reference, outcome: 'succeeded', notify: false })
      .expect(200);
    expect(done.body.returnUrl).toContain(`/portal/invoice?payment=${started.paymentId}`);
    // Coming back proves nothing: the invoice is unchanged until the provider confirms.
    expect((await t.invoice()).paid).toBe('0.00');

    const checked = await t.status(started.paymentId).expect(200);
    expect(checked.body).toMatchObject({
      status: 'succeeded',
      amount: '100.00',
      invoiceStatus: 'paid',
      balance: '0.00',
    });
    const invoice = await t.invoice();
    expect(invoice.paid).toBe('100.00');
    expect(invoice.payments).toHaveLength(1);
    expect(invoice.payments[0]).toMatchObject({ amount: '100.00', reference });

    const [attempt] = await t.attempts();
    expect(attempt).toMatchObject({
      id: started.paymentId,
      provider: 'sandbox',
      status: 'succeeded',
      allocated: '100.00',
      unallocated: '0.00',
      allocation: 'allocated',
    });
    expect(attempt.completedAt).not.toBeNull();

    const audit = await sql.query(
      `select action, actor_type, metadata from audit_events where organization_id = $1 and entity_id = $2 and action in ('invoice.online_payment_started', 'payment.recorded') order by occurred_at`,
      [t.owner.organizationId, t.invoiceId],
    );
    expect(audit.rows.map((r) => [r.action, r.actor_type])).toEqual([
      ['invoice.online_payment_started', 'customer'],
      ['payment.recorded', 'system'],
    ]);
    expect(audit.rows[1].metadata).toMatchObject({ method: 'online', source: 'reconciliation' });

    // Nothing left to pay.
    expect((await t.start().expect(409)).body.code).toBe('nothing_due');
  });

  it('[NOT-001] emails the customer a receipt and tells the office, once', async () => {
    const t = await issued({ email: 'paula@example.test' });
    const started = (await t.start().expect(201)).body;
    const reference = t.referenceOf(started.checkoutUrl);
    await anonymous()
      .post('/api/v1/sandbox-payments/complete')
      .send({ reference, outcome: 'succeeded', notify: false })
      .expect(200);
    await t.status(started.paymentId).expect(200);
    // Asking again changes nothing and sends nothing more.
    await t.status(started.paymentId).expect(200);

    const events = await sql.query<{ event_type: string; payload: Record<string, unknown> }>(
      `select event_type, payload from outbox_events where aggregate_id = $1 and event_type like 'payment.%' order by event_type`,
      [t.invoiceId],
    );
    expect(events.rows.map((r) => r.event_type)).toEqual([
      'payment.receipt_email_requested',
      'payment.received_email_requested',
    ]);
    expect(events.rows[0]!.payload).toMatchObject({
      to: 'paula@example.test',
      customerName: 'Paula Payer',
      title: 'Boiler service',
      amount: '£100.00',
      method: 'Paid online',
      paidInFull: true,
    });
    expect(events.rows[1]!.payload).toMatchObject({
      to: t.owner.email,
      customerName: 'Paula Payer',
      amount: '£100.00',
      paidInFull: true,
    });
    expect(events.rows[1]!.payload.invoiceUrl).toMatch(new RegExp(`/app/invoices/${t.invoiceId}$`));
  });

  it('[FIN-006] sends a receipt for a payment the office records only when asked', async () => {
    const t = await issued({ online: false, email: 'paula@example.test' });
    const record = (amount: string, sendReceipt?: boolean) =>
      t.owner.agent
        .post(`${t.at}/payments`)
        .set(t.h)
        .send({
          amount,
          method: 'cash',
          receivedOn: today(),
          idempotencyKey: randomUUID(),
          ...(sendReceipt === undefined ? {} : { sendReceipt }),
        })
        .expect(201);
    await record('40.00');
    await record('25.00', true);
    const events = await sql.query<{ payload: Record<string, unknown> }>(
      `select payload from outbox_events where aggregate_id = $1 and event_type = 'payment.receipt_email_requested'`,
      [t.invoiceId],
    );
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0]!.payload).toMatchObject({
      amount: '£25.00',
      method: 'Cash',
      balance: '£35.00',
      paidInFull: false,
    });
  });

  it('applies a webhook delivered twice only once (PRD 17.2)', async () => {
    const t = await issued();
    const started = (await t.start().expect(201)).body;
    const reference = t.referenceOf(started.checkoutUrl);
    sandbox().complete(reference, 'succeeded');
    const event = sandbox().signedEvent(reference, { eventId: `evt_${randomUUID()}` });

    await deliver(event.body, event.headers).expect(200, { received: true });
    await deliver(event.body, event.headers).expect(200, { received: true });

    const invoice = await t.invoice();
    expect(invoice.paid).toBe('100.00');
    expect(invoice.payments).toHaveLength(1);
    const events = await sql.query(
      `select outcome, reported_status from payment_provider_events where online_payment_id = $1`,
      [started.paymentId],
    );
    expect(events.rows).toEqual([{ outcome: 'applied', reported_status: 'succeeded' }]);
    const recorded = await sql.query(
      `select count(*)::int as n from audit_events where entity_id = $1 and action = 'payment.recorded'`,
      [t.invoiceId],
    );
    expect(recorded.rows[0].n).toBe(1);
  });

  it('refuses events whose signature does not verify or is stale', async () => {
    const t = await issued();
    const started = (await t.start().expect(201)).body;
    const reference = t.referenceOf(started.checkoutUrl);
    sandbox().complete(reference, 'succeeded');
    const event = sandbox().signedEvent(reference);

    const tampered = event.body.replace('"succeeded"', '"failed"');
    const bad = await deliver(tampered, event.headers).expect(400);
    expect(bad.body.code).toBe('invalid_signature');
    await deliver(event.body, { 'content-type': 'application/json' }).expect(400);
    const stale = sandbox().signedEvent(reference, {
      timestamp: Math.floor(Date.now() / 1000) - 3600,
    });
    await deliver(stale.body, stale.headers).expect(400);
    const signature = event.headers[SANDBOX_SIGNATURE_HEADER]!;
    const flipped = signature.slice(0, -1) + (signature.endsWith('0') ? '1' : '0');
    await deliver(event.body, { ...event.headers, [SANDBOX_SIGNATURE_HEADER]: flipped }).expect(
      400,
    );
    await deliver(event.body, event.headers, 'acmepay').expect(404);

    expect((await t.invoice()).paid).toBe('0.00');
    const events = await sql.query(
      `select count(*)::int as n from payment_provider_events where online_payment_id = $1`,
      [started.paymentId],
    );
    expect(events.rows[0].n).toBe(0);
  });

  it('acknowledges events for payments it does not know, and changes nothing', async () => {
    const provider = sandbox();
    const { reference } = await provider.createCheckout({
      amountMinor: 500n,
      currency: 'GBP',
      description: 'Not ours',
      returnUrl: 'http://localhost:3000/',
      idempotencyKey: randomUUID(),
      account: null,
      metadata: {},
    });
    provider.complete(reference, 'succeeded');
    const event = provider.signedEvent(reference);
    await deliver(event.body, event.headers).expect(200, { received: true });
  });

  it('lets a declined payment be retried, and ignores an event that arrives late', async () => {
    const t = await issued();
    const started = (await t.start().expect(201)).body;
    const reference = t.referenceOf(started.checkoutUrl);

    await anonymous()
      .post('/api/v1/sandbox-payments/complete')
      .send({ reference, outcome: 'failed' })
      .expect(200);
    let [attempt] = await t.attempts();
    expect(attempt).toMatchObject({ status: 'failed', allocation: null });
    expect(attempt.failureReason).toContain('declined');
    // Signed now, delivered after the retry succeeds: a late, out-of-order "failed" event.
    const lateFailure = sandbox().signedEvent(reference, { eventId: `evt_${randomUUID()}` });
    expect((await t.status(started.paymentId).expect(200)).body).toMatchObject({
      status: 'failed',
      balance: '100.00',
    });

    await anonymous()
      .post('/api/v1/sandbox-payments/complete')
      .send({ reference, outcome: 'succeeded' })
      .expect(200);
    [attempt] = await t.attempts();
    expect(attempt).toMatchObject({ status: 'succeeded', failureReason: '' });

    // The late "failed" event does not undo the payment.
    await deliver(lateFailure.body, lateFailure.headers).expect(200);
    [attempt] = await t.attempts();
    expect(attempt.status).toBe('succeeded');
    expect((await t.invoice()).paid).toBe('100.00');
    const outcomes = await sql.query(
      `select reported_status, outcome from payment_provider_events where online_payment_id = $1 order by received_at`,
      [started.paymentId],
    );
    expect(outcomes.rows).toContainEqual({ reported_status: 'failed', outcome: 'ignored' });

    // A finished checkout cannot be paid twice on the provider page.
    await anonymous()
      .post('/api/v1/sandbox-payments/complete')
      .send({ reference, outcome: 'succeeded' })
      .expect(409);
  });

  it('keeps money beyond what is owed unallocated, for the office to refund', async () => {
    const t = await issued();
    const started = (await t.start().expect(201)).body;
    const reference = t.referenceOf(started.checkoutUrl);
    // Meanwhile the office records 60.00 paid in cash.
    await t.owner.agent
      .post(`${t.at}/payments`)
      .set(t.h)
      .send({ amount: '60', method: 'cash', receivedOn: today(), idempotencyKey: randomUUID() })
      .expect(201);

    await anonymous()
      .post('/api/v1/sandbox-payments/complete')
      .send({ reference, outcome: 'succeeded' })
      .expect(200);
    const invoice = await t.invoice();
    expect(invoice.paid).toBe('100.00');
    expect(invoice.balance).toBe('0.00');
    const [attempt] = await t.attempts();
    expect(attempt).toMatchObject({
      status: 'succeeded',
      amount: '100.00',
      allocated: '40.00',
      unallocated: '60.00',
      allocation: 'partially_allocated',
    });
    const audit = await sql.query(
      `select metadata from audit_events where entity_id = $1 and action = 'invoice.online_payment_unallocated'`,
      [t.invoiceId],
    );
    expect(audit.rows[0].metadata).toMatchObject({ unallocated: '60.00', amount: '100.00' });
  });

  it('lets the office ask the provider when the webhook is missing', async () => {
    const t = await issued();
    const started = (await t.start().expect(201)).body;
    const reference = t.referenceOf(started.checkoutUrl);
    sandbox().complete(reference, 'succeeded');

    const checked = await t.owner.agent
      .post(`${t.at}/online-payments/${started.paymentId}/check`)
      .set(t.h)
      .expect(200);
    expect(checked.body).toMatchObject({ status: 'succeeded', allocated: '100.00' });
    expect(checked.body.checkedAt).not.toBeNull();
    expect((await t.invoice()).paid).toBe('100.00');
  });

  it('keeps attempts inside their organization', async () => {
    const t = await issued();
    const started = (await t.start().expect(201)).body;
    const other = await ownerWithOrg();
    const h = { 'X-Organization-Id': other.organizationId };
    await other.agent.get(`${t.at}/online-payments`).set(h).expect(404);
    await other.agent.post(`${t.at}/online-payments/${started.paymentId}/check`).set(h).expect(404);
    // A payment id from another invoice is not found through this invoice's link.
    const u = await issued();
    await u.status(started.paymentId).expect(404);
  });

  it('refuses the sandbox provider in production', () => {
    const production = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://u:p@db.example.com:5432/fsm',
      AUTH_SECRET: 'x'.repeat(40),
      STORAGE_ENDPOINT: 'https://s3.example.com',
      STORAGE_ACCESS_KEY: 'k',
      STORAGE_SECRET_KEY: 's',
      DATA_ENCRYPTION_KEY: 'a'.repeat(44),
    };
    expect(() => loadConfig({ ...production, PAYMENT_PROVIDER: 'sandbox' })).toThrow(
      /PAYMENT_PROVIDER/,
    );
    expect(loadConfig(production).paymentProvider).toBeNull();
    expect(loadConfig({ NODE_ENV: 'development' }).paymentProvider).toBe('sandbox');
  });
});

describe('[FIN-006] with no payment provider configured', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await createTestApp({ config: { paymentProvider: null } });
  });
  afterAll(async () => {
    await app.close();
  });

  it('has no webhook, no sandbox pages and no provider in settings', async () => {
    const anonymous = () => request(app.getHttpServer());
    await anonymous()
      .post('/api/v1/webhooks/provider/sandbox')
      .set('content-type', 'application/json')
      .send('{}')
      .expect(404);
    await anonymous()
      .post('/api/v1/sandbox-payments/view')
      .send({ reference: 'sbx_123' })
      .expect(404);
    const start = await anonymous()
      .post('/api/v1/public/invoices/pay')
      .send({ token: 'x'.repeat(43) })
      .expect(404);
    expect(start.body.code).toBe('link_not_found');
  });
});
