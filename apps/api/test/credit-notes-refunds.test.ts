import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[FIN-007] credit notes, refunds and payment reversals', () => {
  let app: INestApplication;
  let sql: pg.Client;
  const { ownerWithOrg } = fixtures(
    () => app,
    () => sql,
  );
  const anonymous = () => request(app.getHttpServer());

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

  /** An issued invoice for 100.00 with its customer link token. */
  async function issued() {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Rita', lastName: 'Refund' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '4 Credit Rd', city: 'Bath', countryCode: 'GB' })
        .expect(201)
    ).body;
    const draft = (
      await owner.agent
        .post('/api/v1/invoices')
        .set(h)
        .send({
          customerId: customer.id,
          serviceLocationId: location.id,
          title: 'Repair',
          lines: [
            {
              itemType: 'service',
              name: 'Labour',
              quantity: '2',
              unitPrice: '50',
              taxTreatment: 'taxable',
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
    const post = (path: string, body: object) => owner.agent.post(`${at}${path}`).set(h).send(body);
    const pay = (amount: string) =>
      post('/payments', {
        amount,
        method: 'card',
        receivedOn: today(),
        idempotencyKey: randomUUID(),
      }).expect(201);
    const credit = (amount: string, extra: object = {}) =>
      post('/credit-notes', {
        amount,
        issuedOn: today(),
        reason: 'Goodwill discount',
        idempotencyKey: randomUUID(),
        ...extra,
      });
    const refund = (paymentId: string, body: object) =>
      post(`/payments/${paymentId}/refunds`, {
        refundedOn: today(),
        idempotencyKey: randomUUID(),
        ...body,
      });
    return {
      owner,
      h,
      id: draft.id as string,
      number: draft.number as string,
      at,
      token,
      pay,
      credit,
      refund,
    };
  }

  it('credits only what is unpaid, numbers credit notes per invoice and keeps the invoice as issued', async () => {
    const s = await issued();
    await s.pay('30');
    const over = await s.credit('70.01').expect(422);
    expect(over.body.errors[0]).toMatchObject({ path: 'body.amount', code: 'exceeds_balance' });
    const noReason = await s.credit('10', { reason: '' }).expect(422);
    expect(noReason.body.errors[0].path).toBe('body.reason');
    const future = await s.credit('10', { issuedOn: '2999-01-01' }).expect(422);
    expect(future.body.errors[0].path).toBe('body.issuedOn');

    const key = randomUUID();
    const first = (await s.credit('20', { idempotencyKey: key }).expect(201)).body;
    expect(first).toMatchObject({
      lifecycle: 'issued',
      status: 'partially_paid',
      total: '100.00',
      credited: '20.00',
      paid: '30.00',
      balance: '50.00',
      creditNotes: [{ number: `${s.number}-C1`, amount: '20.00', reason: 'Goodwill discount' }],
    });
    // A retried submit issues nothing new.
    const replay = (await s.credit('20', { idempotencyKey: key }).expect(201)).body;
    expect(replay.creditNotes).toHaveLength(1);

    const second = (await s.credit('50').expect(201)).body;
    expect(second).toMatchObject({ status: 'paid', credited: '70.00', balance: '0.00' });
    expect(second.creditNotes.map((c: { number: string }) => c.number)).toEqual([
      `${s.number}-C1`,
      `${s.number}-C2`,
    ]);
    expect(second.allowedActions).toEqual([]);
    // Credited or paid invoices are not voided; their records stay.
    await s.owner.agent
      .post(`${s.at}/void`)
      .set(s.h)
      .send({ version: second.version, reason: 'Oops' })
      .expect(409);

    // The customer sees the credit notes, with their reasons, and the reduced balance.
    const view = (
      await anonymous().post('/api/v1/public/invoices/view').send({ token: s.token }).expect(200)
    ).body;
    expect(view).toMatchObject({
      status: 'paid',
      credited: '70.00',
      balance: '0.00',
      creditNotes: [
        { number: `${s.number}-C1`, amount: '20.00', reason: 'Goodwill discount' },
        { number: `${s.number}-C2`, amount: '50.00' },
      ],
    });

    // The database refuses credits beyond what is unpaid, and changes to credit notes.
    await expect(
      sql.query(
        `insert into credit_notes (id, organization_id, invoice_id, sequence, number, amount_minor, currency, issued_on, reason, idempotency_key)
         values (uuidv7(), $1, $2, 9, 'X-9', 1, 'GBP', current_date, 'x', gen_random_uuid())`,
        [s.owner.organizationId, s.id],
      ),
    ).rejects.toThrow(/invoices_credited_check/);
  });

  it('marks an invoice credited in full, and lists it under its own filter', async () => {
    const s = await issued();
    const full = (await s.credit('100').expect(201)).body;
    expect(full).toMatchObject({ status: 'credited', balance: '0.00', allowedActions: [] });
    const list = (await s.owner.agent.get('/api/v1/invoices?status=credited').set(s.h).expect(200))
      .body;
    expect(list.data.map((i: { id: string }) => i.id)).toEqual([s.id]);
    const paidList = (await s.owner.agent.get('/api/v1/invoices?status=paid').set(s.h).expect(200))
      .body;
    expect(paidList.data).toHaveLength(0);
  });

  it('refunds and reverses payments without erasing them, up to what is left of each', async () => {
    const s = await issued();
    const paid = (await s.pay('100')).body;
    expect(paid.status).toBe('paid');
    const payment = paid.payments[0];
    expect(payment).toMatchObject({ amount: '100.00', refundable: '100.00', refunds: [] });

    const noMethod = await s
      .refund(payment.id, { kind: 'refund', amount: '10', reason: 'Overcharged' })
      .expect(422);
    expect(noMethod.body.errors[0].path).toBe('body.method');

    const key = randomUUID();
    const refunded = (
      await s
        .refund(payment.id, {
          kind: 'refund',
          method: 'bank_transfer',
          amount: '25',
          reason: 'Part not used',
          reference: 'RF-1',
          idempotencyKey: key,
        })
        .expect(201)
    ).body;
    expect(refunded).toMatchObject({ status: 'partially_paid', paid: '75.00', balance: '25.00' });
    expect(refunded.payments[0]).toMatchObject({
      amount: '100.00',
      refundable: '75.00',
      refunds: [
        {
          kind: 'refund',
          amount: '25.00',
          method: 'bank_transfer',
          reason: 'Part not used',
          reference: 'RF-1',
          recordedBy: { name: 'Olive Owner' },
        },
      ],
    });
    const replay = (
      await s
        .refund(payment.id, {
          kind: 'refund',
          method: 'bank_transfer',
          amount: '25',
          reason: 'Part not used',
          idempotencyKey: key,
        })
        .expect(201)
    ).body;
    expect(replay.paid).toBe('75.00');

    // Credit the refunded part so the invoice is settled again.
    const settled = (await s.credit('25', { reason: 'Part not used' }).expect(201)).body;
    expect(settled).toMatchObject({ status: 'paid', balance: '0.00', credited: '25.00' });

    const tooMuch = await s
      .refund(payment.id, { kind: 'reversal', amount: '75.01', reason: 'Card chargeback' })
      .expect(422);
    expect(tooMuch.body.errors[0]).toMatchObject({ path: 'body.amount', code: 'exceeds_payment' });
    const reversed = (
      await s
        .refund(payment.id, { kind: 'reversal', amount: '75', reason: 'Card chargeback' })
        .expect(201)
    ).body;
    expect(reversed).toMatchObject({ paid: '0.00', balance: '75.00', status: 'issued' });
    expect(reversed.payments[0]).toMatchObject({ amount: '100.00', refundable: '0.00' });
    expect(reversed.payments[0].refunds[1]).toMatchObject({ kind: 'reversal', method: null });

    const view = (
      await anonymous().post('/api/v1/public/invoices/view').send({ token: s.token }).expect(200)
    ).body;
    expect(view.payments).toEqual([{ amount: '100.00', receivedOn: today() }]);
    expect(view.refunds).toEqual([
      { kind: 'refund', amount: '25.00', refundedOn: today() },
      { kind: 'reversal', amount: '75.00', refundedOn: today() },
    ]);
    expect(JSON.stringify(view)).not.toContain('chargeback');

    // Refunds are append-only, and the database keeps them within the payment.
    await expect(
      sql.query(
        `insert into payment_refunds (id, organization_id, payment_id, invoice_id, kind, amount_minor, currency, refunded_on, reason, idempotency_key)
         values (uuidv7(), $1, $2, $3, 'reversal', 1, 'GBP', current_date, 'x', gen_random_uuid())`,
        [s.owner.organizationId, payment.id, s.id],
      ),
    ).rejects.toThrow(/cannot exceed the payment/);

    const { rows } = await sql.query<{ action: string }>(
      `select action from audit_events where entity_id = $1 and action in ('payment.refunded', 'payment.reversed', 'invoice.credited') order by id`,
      [s.id],
    );
    expect(rows.map((r) => r.action)).toEqual([
      'payment.refunded',
      'invoice.credited',
      'payment.reversed',
    ]);
  });

  it('refuses refunds of another invoice’s payment and keeps them inside the organization', async () => {
    const a = await issued();
    const b = await issued();
    const paidA = (await a.pay('10')).body;
    const wrong = await b
      .refund(paidA.payments[0].id, { kind: 'reversal', amount: '1', reason: 'x' })
      .expect(404);
    expect(wrong.body.code).toBe('payment_not_found');
    await a.owner.agent
      .post(`${a.at}/payments/${randomUUID()}/refunds`)
      .set(a.h)
      .send({
        kind: 'reversal',
        amount: '1',
        reason: 'x',
        refundedOn: today(),
        idempotencyKey: randomUUID(),
      })
      .expect(404);
  });
});
