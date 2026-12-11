import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[QUO-007] quote deposits', () => {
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

  const line = (name: string, unitPrice: string, extra: object = {}) => ({
    itemType: 'service',
    name,
    quantity: '1',
    unitPrice,
    taxTreatment: 'taxable',
    ...extra,
  });
  const today = () => new Date().toISOString().slice(0, 10);

  /** Base 100 plus an optional 40, tax 10%, with the given deposit rule. */
  async function setup(deposit: object) {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Dora', lastName: 'Deposit' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '5 Down Rd', city: 'Leeds', countryCode: 'GB' })
        .expect(201)
    ).body;
    const createQuote = (body: object) =>
      owner.agent
        .post('/api/v1/quotes')
        .set(h)
        .send({
          customerId: customer.id,
          serviceLocationId: location.id,
          title: 'Roof repair',
          taxRate: '10',
          lines: [line('Roof repair', '100'), line('Gutter guard', '40', { optional: true })],
          ...body,
        });
    const draft = (await createQuote({ deposit }).expect(201)).body;
    const at = (path = '') => `/api/v1/quotes/${draft.id}${path}`;
    async function sendAndApprove(selectedOptions: number[] = []) {
      const sent = (
        await owner.agent.post(at('/send')).set(h).send({ version: draft.version }).expect(200)
      ).body;
      const token = (sent.customerUrl as string).split('#')[1]!;
      const view = (await anonymous().post('/api/v1/public/quotes/view').send({ token })).body;
      const approved = (
        await anonymous()
          .post('/api/v1/public/quotes/respond')
          .send({ token, revision: 1, action: 'approve', name: 'Dora', selectedOptions })
          .expect(200)
      ).body;
      return { view, approved, quote: (await owner.agent.get(at()).set(h).expect(200)).body };
    }
    return { owner, h, draft, at, createQuote, sendAndApprove };
  }

  const record = (amount: string, extra: object = {}) => ({
    amount,
    method: 'bank_transfer',
    receivedOn: today(),
    reference: 'DEP-1',
    ...extra,
  });

  it('validates the rule and keeps it on the quote and the issued document', async () => {
    const s = await setup({ type: 'percent', percent: '25' });
    expect(s.draft.deposit).toEqual({ type: 'percent', percent: '25' });
    expect(s.draft.depositStatus).toEqual({
      state: 'on_approval',
      amount: '27.50',
      received: null,
      appliedTo: null,
    });

    for (const percent of ['0', '100.01', '12.345']) {
      const bad = await s.createQuote({ deposit: { type: 'percent', percent } }).expect(422);
      expect(bad.body.errors[0].path).toMatch(/^body\.deposit/);
    }
    const tooFine = await s.createQuote({ deposit: { type: 'fixed', amount: '10.001' } });
    expect(tooFine.status).toBe(422);
    const zero = await s.createQuote({ deposit: { type: 'fixed', amount: '0' } }).expect(422);
    expect(zero.body.errors[0].path).toBe('body.deposit.amount');

    // A rule can be changed or removed while the quote is a draft.
    const none = (
      await s.owner.agent
        .patch(s.at())
        .set(s.h)
        .send({ version: s.draft.version, deposit: { type: 'none' } })
        .expect(200)
    ).body;
    expect(none.depositStatus.state).toBe('not_required');
    const fixed = (
      await s.owner.agent
        .patch(s.at())
        .set(s.h)
        .send({ version: none.version, deposit: { type: 'fixed', amount: '30' } })
        .expect(200)
    ).body;
    expect(fixed.deposit).toEqual({ type: 'fixed', amount: '30' });
    s.draft.version = fixed.version;

    const { view } = await s.sendAndApprove();
    expect(view.document.deposit).toEqual({ type: 'fixed', amount: '30' });
  });

  it('works the deposit out on the accepted total with chosen options', async () => {
    const s = await setup({ type: 'percent', percent: '25' });
    const { approved, quote } = await s.sendAndApprove([1]);
    // (100 + 40) * 1.1 = 154; 25% = 38.50.
    expect(approved.response).toMatchObject({ acceptedTotal: '154.00', depositDue: '38.50' });
    expect(quote.depositStatus).toMatchObject({ state: 'due', amount: '38.50', received: null });
    const audit = await sql.query(
      `select metadata from audit_events where entity_id = $1 and action = 'quote.approved'`,
      [quote.id],
    );
    expect(audit.rows[0].metadata).toMatchObject({ depositDue: '38.50' });
  });

  it('caps a fixed deposit at the accepted total', async () => {
    const s = await setup({ type: 'fixed', amount: '500' });
    const { approved } = await s.sendAndApprove();
    expect(approved.response).toMatchObject({ acceptedTotal: '110.00', depositDue: '110.00' });
  });

  it('records and removes a deposit with the right checks', async () => {
    const s = await setup({ type: 'fixed', amount: '50' });
    // Not approved yet.
    const early = await s.owner.agent.post(s.at('/deposit')).set(s.h).send(record('50'));
    expect(early.status).toBe(409);
    expect(early.body.code).toBe('quote_not_approved');

    await s.sendAndApprove();
    const tooMuch = await s.owner.agent
      .post(s.at('/deposit'))
      .set(s.h)
      .send(record('110.01'))
      .expect(422);
    expect(tooMuch.body.errors[0].path).toBe('body.amount');
    const future = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    await s.owner.agent
      .post(s.at('/deposit'))
      .set(s.h)
      .send(record('50', { receivedOn: future }))
      .expect((r) => expect([409, 422]).toContain(r.status));

    const recorded = (
      await s.owner.agent.post(s.at('/deposit')).set(s.h).send(record('50')).expect(200)
    ).body;
    expect(recorded.depositStatus).toMatchObject({
      state: 'received',
      amount: '50.00',
      received: { amount: '50.00', method: 'bank_transfer', reference: 'DEP-1' },
      appliedTo: null,
    });
    expect(recorded.depositStatus.received.recordedBy).not.toBeNull();
    const again = await s.owner.agent
      .post(s.at('/deposit'))
      .set(s.h)
      .send(record('50'))
      .expect(409);
    expect(again.body.code).toBe('deposit_already_recorded');

    const removed = (await s.owner.agent.delete(s.at('/deposit')).set(s.h).expect(200)).body;
    expect(removed.depositStatus.state).toBe('due');
    const nothing = await s.owner.agent.delete(s.at('/deposit')).set(s.h).expect(409);
    expect(nothing.body.code).toBe('no_deposit');

    const audit = await sql.query(
      `select action from audit_events where entity_id = $1 and action like 'quote.deposit%' order by occurred_at`,
      [s.draft.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual([
      'quote.deposit_recorded',
      'quote.deposit_removed',
    ]);
  });

  it('refuses a deposit on a quote that asks for none', async () => {
    const s = await setup({ type: 'none' });
    await s.sendAndApprove();
    const r = await s.owner.agent.post(s.at('/deposit')).set(s.h).send(record('10')).expect(409);
    expect(r.body.code).toBe('deposit_not_required');
  });

  it('with deposits required before work, an unpaid deposit blocks the job unless a reason is given', async () => {
    const s = await setup({ type: 'percent', percent: '50' });
    const settings = await s.owner.agent.get('/api/v1/settings/business').set(s.h).expect(200);
    expect(settings.body.depositPolicy).toBe('advisory');
    await sql.query(
      `update organization_settings set deposit_policy = 'before_job' where organization_id = $1`,
      [s.owner.organizationId],
    );
    const { quote } = await s.sendAndApprove();
    const blocked = await s.owner.agent
      .post(s.at('/convert-to-job'))
      .set(s.h)
      .send({ version: quote.version })
      .expect(409);
    expect(blocked.body).toMatchObject({ code: 'deposit_unpaid', depositDue: '55.00' });

    await s.owner.agent
      .post(s.at('/convert-to-job'))
      .set(s.h)
      .send({ version: quote.version, depositOverrideReason: 'Long-standing customer' })
      .expect(201);
    const audit = await sql.query(
      `select metadata from audit_events where entity_id = $1 and action = 'quote.converted'`,
      [quote.id],
    );
    expect(audit.rows[0].metadata).toMatchObject({
      depositOverrideReason: 'Long-standing customer',
    });
  });

  it('with a recorded deposit the job is created, and the job invoice takes it as a payment', async () => {
    const s = await setup({ type: 'fixed', amount: '40' });
    await sql.query(
      `update organization_settings set deposit_policy = 'before_job' where organization_id = $1`,
      [s.owner.organizationId],
    );
    const { quote } = await s.sendAndApprove();
    const recorded = (
      await s.owner.agent.post(s.at('/deposit')).set(s.h).send(record('40')).expect(200)
    ).body;
    const job = (
      await s.owner.agent
        .post(s.at('/convert-to-job'))
        .set(s.h)
        .send({ version: recorded.version })
        .expect(201)
    ).body;
    expect(quote.id).toBe(s.draft.id);

    const draft = (
      await s.owner.agent.post(`/api/v1/jobs/${job.id}/invoices`).set(s.h).send({}).expect(201)
    ).body;
    expect(draft.payments).toEqual([]);
    const issued = (
      await s.owner.agent
        .post(`/api/v1/invoices/${draft.id}/issue`)
        .set(s.h)
        .send({ version: draft.version })
        .expect(200)
    ).body;
    const invoice = (
      await s.owner.agent.get(`/api/v1/invoices/${issued.invoice.id}`).set(s.h).expect(200)
    ).body;
    expect(invoice.total).toBe('110.00');
    expect(invoice.payments).toHaveLength(1);
    expect(invoice.payments[0]).toMatchObject({ amount: '40.00', method: 'bank_transfer' });
    expect(invoice.balance).toBe('70.00');

    const after = (await s.owner.agent.get(s.at()).set(s.h).expect(200)).body;
    expect(after.depositStatus).toMatchObject({
      state: 'applied',
      appliedTo: { id: invoice.id, number: invoice.number },
    });
    const locked = await s.owner.agent.delete(s.at('/deposit')).set(s.h).expect(409);
    expect(locked.body.code).toBe('deposit_applied');
    // The database refuses changes to an applied deposit too.
    await expect(
      sql.query(`delete from quote_deposits where quote_id = $1`, [s.draft.id]),
    ).rejects.toThrow();
  });
});
