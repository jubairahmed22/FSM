import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { REFUND_REQUEST_STATUSES as DB_REFUND_STATUSES } from '@fsm/database';
import { REFUND_REQUEST_STATUSES } from '@fsm/domain';
import type Stripe from 'stripe';
import { describeDestination, refundState } from '../src/modules/payments/stripe-provider.js';
import { FakeStripe, stripeEvent } from './fake-stripe.js';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

const WEBHOOK_SECRET = 'whsec_testsecretfortherefundendpoint';

describe('[FIN-007] [FIN-006] D-4 refunds: back through Stripe, confirmed, with optional approval', () => {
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

  type Owner = Awaited<ReturnType<typeof ownerWithOrg>>;

  async function updateSettings(owner: Owner, patch: Record<string, unknown>) {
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
        .send({ ...rest, organization: org, ...patch })
        .expect(200)
    ).body;
  }

  const deliver = (e: { payload: string; header: string }) =>
    anonymous()
      .post('/api/v1/webhooks/provider/stripe')
      .set({ 'content-type': 'application/json', 'stripe-signature': e.header })
      .send(e.payload);

  /** A connected business with an issued 100.00 invoice the customer paid online. */
  async function paidOnline(options: { threshold?: string } = {}) {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    await updateSettings(owner, {
      onlinePayments: true,
      ...(options.threshold ? { refundApprovalThreshold: options.threshold } : {}),
    });
    await owner.agent.post('/api/v1/payment-account/onboarding').set(h).expect(200);
    const account = (
      await sql.query(
        `select external_account_id from payment_accounts where organization_id = $1`,
        [owner.organizationId],
      )
    ).rows[0].external_account_id as string;
    Object.assign(fake.accounts.get(account)!, { cardStatus: 'active', waitingOnUser: 0 });
    await owner.agent.post('/api/v1/payment-account/refresh').set(h).expect(200);
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Rae', lastName: 'Refund' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '2 Return Row', city: 'York', countryCode: 'GB' })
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
              quantity: '1',
              unitPrice: '100',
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
    const started = (
      await anonymous().post('/api/v1/public/invoices/pay').send({ token }).expect(201)
    ).body;
    const session = (started.checkoutUrl as string).split('/').pop()!;
    fake.pay(session);
    await deliver(
      stripeEvent(
        WEBHOOK_SECRET,
        'checkout.session.completed',
        fake.sessionBody(fake.sessions.get(session)!),
        account,
      ),
    ).expect(200);
    const invoice = async (who: { agent: Owner['agent'] } = owner) =>
      (await who.agent.get(at).set(h).expect(200)).body;
    const paymentId = (await invoice()).payments[0].id as string;
    const refund = (body: Record<string, unknown>, who: { agent: Owner['agent'] } = owner) =>
      who.agent
        .post(`${at}/payments/${paymentId}/refunds`)
        .set(h)
        .send({
          kind: 'refund',
          method: 'card',
          refundedOn: new Date().toISOString().slice(0, 10),
          reason: 'Customer cancelled part of the work',
          idempotencyKey: randomUUID(),
          ...body,
        });
    return { owner, h, at, account, session, paymentId, invoice, refund };
  }

  const lastRefundCall = () => fake.calls.filter((c) => c.path === '/v1/refunds').at(-1)!;
  const latestRefund = () => [...fake.refunds.values()].at(-1)!;
  const refundEvent = (type: string, account: string, id?: string) =>
    stripeEvent(WEBHOOK_SECRET, type, fake.refundBody(latestRefund()), account, { id });

  it('keeps the database list of refund request statuses in step with the domain', () => {
    expect([...DB_REFUND_STATUSES]).toEqual([...REFUND_REQUEST_STATUSES]);
  });

  it('refunds an online payment through Stripe, to the card it came from, once Stripe confirms', async () => {
    const t = await paidOnline();
    const preview = (
      await t.owner.agent.get(`${t.at}/payments/${t.paymentId}/refund-preview`).set(t.h).expect(200)
    ).body;
    expect(preview).toEqual({
      channel: 'provider',
      provider: 'stripe',
      destination: 'Visa ending 4242',
      disputed: false,
      refundable: '100.00',
      approvalThreshold: null,
    });

    // Whatever was picked, the money goes back the way it came.
    const after = (await t.refund({ amount: '40', method: 'cash' }).expect(201)).body;
    const call = lastRefundCall();
    expect(call.account).toBe(t.account);
    const requestRow = (
      await sql.query(`select id, method, status from refund_requests where payment_id = $1`, [
        t.paymentId,
      ])
    ).rows[0];
    expect(requestRow).toMatchObject({ method: 'card', status: 'succeeded' });
    expect(call.idempotencyKey).toBe(`refund-${requestRow.id}`);
    expect(call.form).toMatchObject({
      payment_intent: `pi_${t.session.slice(8)}`,
      amount: '4000',
      reason: 'requested_by_customer',
      'metadata[fsm_refund_request_id]': requestRow.id,
    });
    expect(after).toMatchObject({ paid: '60.00', balance: '40.00' });
    expect(after.payments[0].onlineProvider).toBe('stripe');
    expect(after.payments[0].refundable).toBe('60.00');
    expect(after.payments[0].refunds).toHaveLength(1);
    expect(after.payments[0].refunds[0]).toMatchObject({
      kind: 'refund',
      amount: '40.00',
      method: 'card',
      reference: latestRefund().id,
    });
    const audit = await sql.query(
      `select action, actor_type from audit_events where organization_id = $1 and action like 'payment.refund%' order by occurred_at`,
      [t.owner.organizationId],
    );
    expect(audit.rows).toEqual([
      { action: 'payment.refund_requested', actor_type: 'user' },
      { action: 'payment.refunded', actor_type: 'system' },
    ]);

    // An online payment cannot be "reversed" by hand.
    const reversal = await t.refund({ kind: 'reversal', amount: '10', method: undefined });
    expect(reversal.status).toBe(409);
    expect(reversal.body.code).toBe('online_payment_reversal');
  });

  it('shows a pending refund, holds its amount, and counts it only when Stripe confirms', async () => {
    const t = await paidOnline();
    fake.nextRefundStatus = 'pending';
    const pending = (await t.refund({ amount: '40' }).expect(201)).body;
    fake.nextRefundStatus = 'succeeded';
    expect(pending).toMatchObject({ paid: '100.00' });
    expect(pending.payments[0].refunds).toHaveLength(0);
    expect(pending.payments[0].refundable).toBe('60.00');
    expect(pending.payments[0].refundRequests[0]).toMatchObject({
      status: 'processing',
      channel: 'provider',
      amount: '40.00',
      allowedActions: ['check'],
    });
    // The held amount cannot be refunded twice.
    const tooMuch = await t.refund({ amount: '70' });
    expect(tooMuch.status).toBe(422);

    fake.settleRefund(latestRefund().id, 'succeeded');
    const event = refundEvent('refund.updated', t.account);
    await deliver(event).expect(200);
    await deliver(event).expect(200);
    const done = await t.invoice();
    expect(done).toMatchObject({ paid: '60.00' });
    expect(done.payments[0].refunds).toHaveLength(1);
    expect(done.payments[0].refundRequests[0].status).toBe('succeeded');
    expect(done.payments[0].refundable).toBe('60.00');
  });

  it('leaves the invoice alone when a refund fails, and tells whoever asked', async () => {
    const t = await paidOnline();
    const finance = await t.owner.addMember('finance');
    fake.nextRefundStatus = 'pending';
    await t.refund({ amount: '40' }, finance).expect(201);
    fake.nextRefundStatus = 'succeeded';
    fake.settleRefund(latestRefund().id, 'failed', 'expired_or_canceled_card');
    await deliver(refundEvent('refund.failed', t.account)).expect(200);
    const inv = await t.invoice();
    expect(inv).toMatchObject({ paid: '100.00' });
    expect(inv.payments[0].refundable).toBe('100.00');
    expect(inv.payments[0].refundRequests[0]).toMatchObject({
      status: 'failed',
      failureReason: "The customer's card has expired or was cancelled.",
    });
    const note = await sql.query(
      `select m.template, m.recipient_user_id = u.id as to_requester
         from notification_messages m join users u on u.email = $2
        where m.organization_id = $1 and m.template = 'refund_update'`,
      [t.owner.organizationId, finance.email],
    );
    expect(note.rows).toEqual([{ template: 'refund_update', to_requester: true }]);
  });

  it('puts the money back on the invoice when a confirmed refund later fails', async () => {
    const t = await paidOnline();
    await t.refund({ amount: '40' }).expect(201);
    expect((await t.invoice()).paid).toBe('60.00');
    fake.settleRefund(latestRefund().id, 'failed', 'lost_or_stolen_card');
    await deliver(refundEvent('refund.failed', t.account)).expect(200);
    const inv = await t.invoice();
    expect(inv).toMatchObject({ paid: '100.00', balance: '0.00' });
    expect(inv.payments).toHaveLength(2);
    expect(inv.payments[1].notes).toContain('Refund returned');
    expect(inv.payments[1].reference).toBe(latestRefund().id);
    expect(inv.payments[0].refundRequests[0].status).toBe('failed');
  });

  it('refuses to refund a disputed payment and explains why, recording the attempt', async () => {
    const t = await paidOnline();
    fake.sessions.get(t.session)!.disputed = true;
    const preview = (
      await t.owner.agent.get(`${t.at}/payments/${t.paymentId}/refund-preview`).set(t.h).expect(200)
    ).body;
    expect(preview.disputed).toBe(true);
    const res = await t.refund({ amount: '40' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('refund_declined');
    expect(res.body.detail).toContain('disputed this payment');
    const inv = await t.invoice();
    expect(inv.paid).toBe('100.00');
    expect(inv.payments[0].refundRequests[0]).toMatchObject({ status: 'failed' });
    expect(inv.payments[0].refundable).toBe('100.00');
  });

  it('says what to do when Stripe declines for a low balance', async () => {
    const t = await paidOnline();
    fake.refuseNextRefund = 'balance_insufficient';
    const res = await t.refund({ amount: '40' });
    expect(res.status).toBe(409);
    expect(res.body.detail).toBe(
      'Your Stripe balance is too low to cover this refund. Add funds in your Stripe Dashboard, then try again.',
    );
  });

  it('keeps a refund pending when Stripe does not answer, and never refunds twice on retry', async () => {
    const t = await paidOnline();
    fake.failRefunds = 3;
    const res = await t.refund({ amount: '40' });
    expect(res.status).toBe(503);
    expect(res.body.detail).toContain('saved as pending');
    const held = await t.invoice();
    expect(held.paid).toBe('100.00');
    expect(held.payments[0].refundable).toBe('60.00');
    const requestId = held.payments[0].refundRequests[0].id as string;
    const before = fake.refunds.size;
    const checked = (
      await t.owner.agent.post(`${t.at}/refund-requests/${requestId}/check`).set(t.h).expect(200)
    ).body;
    expect(checked.paid).toBe('60.00');
    expect(fake.refunds.size).toBe(before + 1);
    // Asking again reuses the same idempotency key: Stripe returns the same refund.
    const keys = fake.calls
      .filter((c) => c.path === '/v1/refunds' && c.account === t.account)
      .map((c) => c.idempotencyKey);
    expect(new Set(keys)).toEqual(new Set([`refund-${requestId}`]));
    await t.owner.agent.post(`${t.at}/refund-requests/${requestId}/check`).set(t.h).expect(409);
  }, 30_000);

  it('ignores a refund event from another Stripe account', async () => {
    const t = await paidOnline();
    fake.nextRefundStatus = 'pending';
    await t.refund({ amount: '40' }).expect(201);
    fake.nextRefundStatus = 'succeeded';
    fake.settleRefund(latestRefund().id, 'succeeded');
    await deliver(refundEvent('refund.updated', 'acct_somebodyelse')).expect(200);
    expect((await t.invoice()).paid).toBe('100.00');
  });

  it('has no approval step until the business sets an amount', async () => {
    const owner = await ownerWithOrg();
    const settings = (
      await owner.agent
        .get('/api/v1/settings/business')
        .set({ 'X-Organization-Id': owner.organizationId })
        .expect(200)
    ).body;
    expect(settings.refundApprovalThreshold).toBeNull();
  });

  it('holds refunds at or above the approval amount for a second person', async () => {
    const t = await paidOnline({ threshold: '50' });
    const admin = await t.owner.addMember('admin');
    const finance = await t.owner.addMember('finance');

    // Under the amount: straight through.
    await t.refund({ amount: '10' }, finance).expect(201);
    expect(fake.calls.filter((c) => c.path === '/v1/refunds').at(-1)!.form.amount).toBe('1000');

    const calls = fake.calls.filter((c) => c.path === '/v1/refunds').length;
    const held = (await t.refund({ amount: '50' }, admin).expect(201)).body;
    // Nothing asked of Stripe yet; the amount is held.
    expect(fake.calls.filter((c) => c.path === '/v1/refunds').length).toBe(calls);
    expect(held.paid).toBe('90.00');
    expect(held.payments[0].refundable).toBe('40.00');
    const req = held.payments[0].refundRequests.find(
      (r: { status: string }) => r.status === 'awaiting_approval',
    );
    const url = `${t.at}/refund-requests/${req.id}`;

    // The requester sees only "withdraw"; a finance user cannot approve at all.
    const adminView = await t.invoice(admin);
    expect(
      adminView.payments[0].refundRequests.find((r: { id: string }) => r.id === req.id)
        .allowedActions,
    ).toEqual(['withdraw']);
    const own = await admin.agent.post(`${url}/approve`).set(t.h).send({});
    expect(own.status).toBe(409);
    expect(own.body.code).toBe('own_refund_request');
    await finance.agent.post(`${url}/approve`).set(t.h).send({}).expect(403);

    // Approvers were asked by email.
    const asked = await sql.query(
      `select count(*)::int as n from notification_messages
        where organization_id = $1 and template = 'refund_update' and recipient_user_id <> $2`,
      [t.owner.organizationId, admin.userId],
    );
    expect(asked.rows[0].n).toBeGreaterThanOrEqual(1);

    const ownerView = await t.invoice();
    expect(
      ownerView.payments[0].refundRequests.find((r: { id: string }) => r.id === req.id)
        .allowedActions,
    ).toEqual(['approve', 'reject']);
    const approved = (
      await t.owner.agent.post(`${url}/approve`).set(t.h).send({ note: 'Agreed' }).expect(200)
    ).body;
    expect(approved.paid).toBe('40.00');
    expect(fake.calls.filter((c) => c.path === '/v1/refunds').at(-1)!.form.amount).toBe('5000');
    const decided = approved.payments[0].refundRequests.find(
      (r: { id: string }) => r.id === req.id,
    );
    expect(decided).toMatchObject({ status: 'succeeded', decisionNote: 'Agreed' });
    expect(decided.decidedBy.name).toBeTruthy();
    await t.owner.agent.post(`${url}/approve`).set(t.h).send({}).expect(409);
  });

  it('lets an approver turn a refund down and the requester withdraw their own', async () => {
    const t = await paidOnline({ threshold: '20' });
    const finance = await t.owner.addMember('finance');
    const first = (await t.refund({ amount: '30' }, finance).expect(201)).body;
    const a = first.payments[0].refundRequests[0];
    const rejected = (
      await t.owner.agent
        .post(`${t.at}/refund-requests/${a.id}/reject`)
        .set(t.h)
        .send({ note: 'Offer a credit note instead' })
        .expect(200)
    ).body;
    expect(rejected.payments[0].refundRequests[0]).toMatchObject({
      status: 'rejected',
      decisionNote: 'Offer a credit note instead',
    });
    expect(rejected.payments[0].refundable).toBe('100.00');

    const second = (await t.refund({ amount: '30' }, finance).expect(201)).body;
    const b = second.payments[0].refundRequests.find(
      (r: { status: string }) => r.status === 'awaiting_approval',
    );
    await finance.agent
      .post(`${t.at}/refund-requests/${b.id}/reject`)
      .set(t.h)
      .send({})
      .expect(200);
    const actions = await sql.query(
      `select action from audit_events where organization_id = $1 and action in ('payment.refund_rejected', 'payment.refund_withdrawn') order by occurred_at`,
      [t.owner.organizationId],
    );
    expect(actions.rows.map((r) => r.action)).toEqual([
      'payment.refund_rejected',
      'payment.refund_withdrawn',
    ]);
    expect(fake.calls.filter((c) => c.path === '/v1/refunds' && c.form.amount === '3000')).toEqual(
      [],
    );
  });

  it('applies the approval amount to refunds recorded by hand too', async () => {
    const t = await paidOnline({ threshold: '50' });
    // A second, cash payment would overpay; refund the card first so cash can be recorded.
    await t.refund({ amount: '30' }).expect(201);
    await t.owner.agent
      .post(`${t.at}/payments`)
      .set(t.h)
      .send({
        amount: '30',
        method: 'cash',
        receivedOn: new Date().toISOString().slice(0, 10),
        idempotencyKey: randomUUID(),
      })
      .expect(201);
    const inv = await t.invoice();
    const cash = inv.payments.find((p: { method: string }) => p.method === 'cash');
    expect(cash.onlineProvider).toBeNull();
    const finance = await t.owner.addMember('finance');
    const res = await finance.agent
      .post(`${t.at}/payments/${cash.id}/refunds`)
      .set(t.h)
      .send({
        kind: 'refund',
        method: 'cash',
        amount: '30',
        refundedOn: new Date().toISOString().slice(0, 10),
        reason: 'Overpaid',
        idempotencyKey: randomUUID(),
      })
      .expect(201);
    // 30 is under 50: recorded at once, by hand, with the date asked.
    expect(res.body.payments.find((p: { id: string }) => p.id === cash.id).refunds).toHaveLength(1);
  });

  it('maps Stripe refunds and charges onto what the office sees', () => {
    const refund = (status: string, failure_reason: string | null = null) =>
      ({ id: 're_1', status, failure_reason }) as unknown as Stripe.Refund;
    expect(refundState(refund('succeeded'))).toEqual({ id: 're_1', status: 'succeeded' });
    expect(refundState(refund('pending')).status).toBe('pending');
    expect(refundState(refund('requires_action')).status).toBe('pending');
    expect(refundState(refund('canceled', 'merchant_request'))).toEqual({
      id: 're_1',
      status: 'failed',
      failureReason: 'The refund was cancelled from the Stripe Dashboard.',
    });
    expect(refundState(refund('failed', 'something_new')).failureReason).toBe(
      'Stripe could not complete the refund.',
    );
    const charge = (details: unknown) =>
      ({ payment_method_details: details }) as unknown as Stripe.Charge;
    expect(
      describeDestination(
        charge({ type: 'card', card: { brand: 'amex', last4: '0005', wallet: null } }),
      ),
    ).toBe('American Express ending 0005');
    expect(
      describeDestination(
        charge({
          type: 'card',
          card: { brand: 'visa', last4: '4242', wallet: { type: 'apple_pay' } },
        }),
      ),
    ).toBe('Apple Pay (Visa ending 4242)');
    expect(
      describeDestination(charge({ type: 'us_bank_account', us_bank_account: { last4: '6789' } })),
    ).toBe('bank account ending 6789');
    expect(describeDestination(charge(null))).toBeNull();
  });
});
