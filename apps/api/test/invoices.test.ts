import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[FIN-001][FIN-002][FIN-003][FIN-004][FIN-005][CUS-002][JOB-006] invoices', () => {
  let app: INestApplication;
  let sql: pg.Client;
  const { ownerWithOrg } = fixtures(
    () => app,
    () => sql,
  );
  const anonymous = () => request(app.getHttpServer());
  const tokenOf = (url: string) => url.split('#')[1]!;

  beforeAll(async () => {
    app = await createTestApp();
    sql = new pg.Client({ connectionString: inject('databaseUrls').migrator });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.end();
    await app.close();
  });

  async function setup() {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Ivy', lastName: 'Invoice' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '9 Bill St', city: 'Bath', countryCode: 'GB' })
        .expect(201)
    ).body;
    const create = (body: object = {}) =>
      owner.agent
        .post('/api/v1/invoices')
        .set(h)
        .send({
          customerId: customer.id,
          serviceLocationId: location.id,
          title: 'Boiler repair',
          internalNotes: 'SECRET-INVOICE-NOTE',
          lines: [
            {
              itemType: 'service',
              name: 'Labour',
              quantity: '2',
              unitPrice: '50',
              taxTreatment: 'taxable',
            },
          ],
          ...body,
        });
    return { owner, h, customer, location, create };
  }

  const pay = (amount: string, extra: object = {}) => ({
    amount,
    method: 'bank_transfer',
    receivedOn: new Date().toISOString().slice(0, 10),
    reference: 'TX-1',
    idempotencyKey: randomUUID(),
    ...extra,
  });

  it('creates a numbered draft with a due date, edits it, and derives its status', async () => {
    const s = await setup();
    const draft = (await s.create().expect(201)).body;
    expect(draft).toMatchObject({
      number: 'INV-0001',
      lifecycle: 'draft',
      status: 'draft',
      total: '100.00',
      balance: '0.00',
      issueDate: null,
      currency: 'GBP',
    });
    // Default payment terms: 14 days.
    const due = new Date(`${draft.dueDate}T00:00:00Z`).getTime();
    expect(Math.round((due - Date.now()) / 86_400_000)).toBeGreaterThanOrEqual(13);
    expect(draft.allowedActions).toEqual(['edit', 'issue', 'void']);

    const edited = (
      await s.owner.agent
        .patch(`/api/v1/invoices/${draft.id}`)
        .set(s.h)
        .send({ version: draft.version, taxRate: '20' })
        .expect(200)
    ).body;
    expect(edited.total).toBe('120.00');
    await s.owner.agent
      .patch(`/api/v1/invoices/${draft.id}`)
      .set(s.h)
      .send({ version: draft.version, title: 'Stale' })
      .expect(409);
    const past = await s.owner.agent
      .patch(`/api/v1/invoices/${draft.id}`)
      .set(s.h)
      .send({ version: edited.version, dueDate: '2020-01-01' })
      .expect(422);
    expect(past.body.errors[0].path).toBe('body.dueDate');
  });

  it('[FIN-002][PRD 17.2] issues an immutable invoice with a customer link that hides internal data', async () => {
    const s = await setup();
    const draft = (await s.create().expect(201)).body;
    const issued = (
      await s.owner.agent
        .post(`/api/v1/invoices/${draft.id}/issue`)
        .set(s.h)
        .send({ version: draft.version, email: 'ivy@example.test' })
        .expect(200)
    ).body;
    expect(issued.emailed).toBe(true);
    expect(issued.invoice).toMatchObject({
      lifecycle: 'issued',
      status: 'issued',
      balance: '100.00',
      allowedActions: ['record_payment', 'credit', 'void'],
    });
    expect(issued.invoice.issueDate).not.toBeNull();
    const outbox = await sql.query(
      `select payload from outbox_events where aggregate_id = $1 and event_type = 'invoice.email_requested'`,
      [draft.id],
    );
    expect(outbox.rows[0].payload).toMatchObject({
      to: 'ivy@example.test',
      invoiceNumber: 'INV-0001',
    });

    // FIN-002: no edits after issue, through the API or directly in the database.
    await s.owner.agent
      .patch(`/api/v1/invoices/${draft.id}`)
      .set(s.h)
      .send({ version: issued.invoice.version, title: 'Changed' })
      .expect(409);
    await expect(
      sql.query(`update invoices set total_minor = 1, subtotal_minor = 1 where id = $1`, [
        draft.id,
      ]),
    ).rejects.toThrow(/issued and cannot be changed/);
    await expect(
      sql.query(`delete from invoice_line_items where invoice_id = $1`, [draft.id]),
    ).rejects.toThrow(/cannot change/);
    await expect(
      sql.query(`update invoices set lifecycle = 'draft' where id = $1`, [draft.id]),
    ).rejects.toThrow();

    // CUS-002: the customer page shows the document and balance, never internal notes.
    const token = tokenOf(issued.customerUrl);
    const view = await anonymous().post('/api/v1/public/invoices/view').send({ token }).expect(200);
    expect(view.body).toMatchObject({ status: 'issued', balance: '100.00', paid: '0.00' });
    expect(view.body.document).toMatchObject({ issued: true, number: 'INV-0001' });
    expect(JSON.stringify(view.body)).not.toContain('SECRET-INVOICE-NOTE');

    // PRD 17.2: renaming the customer and changing their address leaves the issued invoice as sent.
    const before = view.body.document.customer;
    await s.owner.agent
      .patch(`/api/v1/customers/${s.customer.id}`)
      .set(s.h)
      .send({ version: s.customer.version, firstName: 'Renamed' })
      .expect(200);
    await s.owner.agent
      .patch(`/api/v1/locations/${s.location.id}`)
      .set(s.h)
      .send({ version: s.location.version, line1: '99 Moved Street' })
      .expect(200);
    const again = await anonymous()
      .post('/api/v1/public/invoices/view')
      .send({ token })
      .expect(200);
    expect(again.body.document.customer).toEqual(before);
    expect(again.body.document.lines).toEqual(view.body.document.lines);
    expect(JSON.stringify(again.body)).not.toContain('Renamed');
    expect(JSON.stringify(again.body)).not.toContain('Moved Street');
    expect(JSON.stringify(view.body)).not.toContain('unitCost');
    const viewed = (await s.owner.agent.get(`/api/v1/invoices/${draft.id}`).set(s.h)).body;
    expect(viewed.firstViewedAt).not.toBeNull();

    // A new link revokes the old one; revoking turns the page off.
    const shared = (
      await s.owner.agent
        .post(`/api/v1/invoices/${draft.id}/share`)
        .set(s.h)
        .send({ email: null })
        .expect(200)
    ).body;
    await anonymous().post('/api/v1/public/invoices/view').send({ token }).expect(404);
    const second = tokenOf(shared.customerUrl);
    await anonymous().post('/api/v1/public/invoices/view').send({ token: second }).expect(200);
    await s.owner.agent.post(`/api/v1/invoices/${draft.id}/link/revoke`).set(s.h).expect(200);
    await anonymous().post('/api/v1/public/invoices/view').send({ token: second }).expect(404);
  });

  it('records partial and full payments, never above the balance, idempotently', async () => {
    const s = await setup();
    const draft = (await s.create().expect(201)).body;
    const at = `/api/v1/invoices/${draft.id}`;
    await s.owner.agent.post(`${at}/payments`).set(s.h).send(pay('10')).expect(409);
    const { invoice } = (
      await s.owner.agent.post(`${at}/issue`).set(s.h).send({ version: draft.version }).expect(200)
    ).body;
    expect(invoice.link).not.toBeNull();

    const first = pay('40.00', { notes: 'Deposit' });
    const partial = (await s.owner.agent.post(`${at}/payments`).set(s.h).send(first).expect(201))
      .body;
    expect(partial).toMatchObject({ status: 'partially_paid', paid: '40.00', balance: '60.00' });
    expect(partial.allowedActions).toEqual(['record_payment', 'credit']);
    // A retried submit records nothing new.
    const replay = (await s.owner.agent.post(`${at}/payments`).set(s.h).send(first).expect(201))
      .body;
    expect(replay.paid).toBe('40.00');
    expect(replay.payments).toHaveLength(1);

    const over = await s.owner.agent.post(`${at}/payments`).set(s.h).send(pay('60.01')).expect(422);
    expect(over.body.errors[0]).toMatchObject({ path: 'body.amount', code: 'exceeds_balance' });
    await s.owner.agent.post(`${at}/payments`).set(s.h).send(pay('1.234')).expect(422);
    const future = await s.owner.agent
      .post(`${at}/payments`)
      .set(s.h)
      .send(pay('1', { receivedOn: '2999-01-01' }))
      .expect(422);
    expect(future.body.errors[0].path).toBe('body.receivedOn');

    const paid = (await s.owner.agent.post(`${at}/payments`).set(s.h).send(pay('60')).expect(201))
      .body;
    expect(paid).toMatchObject({ status: 'paid', balance: '0.00', paid: '100.00' });
    expect(paid.payments.map((p: { amount: string }) => p.amount)).toEqual(['40.00', '60.00']);

    // The database refuses overpayment and edits to payments on its own.
    await expect(
      sql.query(
        `insert into payments (id, organization_id, invoice_id, amount_minor, currency, method, received_on, idempotency_key)
         values (uuidv7(), $1, $2, 1, 'GBP', 'cash', current_date, gen_random_uuid())`,
        [s.owner.organizationId, draft.id],
      ),
    ).rejects.toThrow(/invoices_(paid|credited)_check/);
    // A paid invoice cannot be voided.
    await s.owner.agent
      .post(`${at}/void`)
      .set(s.h)
      .send({ version: paid.version, reason: 'Oops' })
      .expect(409);

    const audit = await sql.query(
      `select action, metadata from audit_events where entity_id = $1 and action = 'payment.recorded' order by id`,
      [draft.id],
    );
    expect(audit.rows.map((r) => r.metadata.balance)).toEqual(['60.00', '0.00']);

    const list = (await s.owner.agent.get('/api/v1/invoices?status=paid').set(s.h).expect(200)).body
      .data;
    expect(list.map((i: { id: string }) => i.id)).toEqual([draft.id]);
  });

  it('derives overdue from the due date and lists outstanding invoices', async () => {
    const s = await setup();
    const draft = (await s.create().expect(201)).body;
    await s.owner.agent
      .post(`/api/v1/invoices/${draft.id}/issue`)
      .set(s.h)
      .send({ version: draft.version })
      .expect(200);
    // Simulate time passing: move the dates back (as the migrator, bypassing the guard).
    await sql.query(`alter table invoices disable trigger invoices_guard_issued`);
    await sql.query(
      `update invoices set issue_date = current_date - 30, due_date = current_date - 2 where id = $1`,
      [draft.id],
    );
    await sql.query(`alter table invoices enable trigger invoices_guard_issued`);
    const overdue = (await s.owner.agent.get(`/api/v1/invoices/${draft.id}`).set(s.h)).body;
    expect(overdue).toMatchObject({ status: 'overdue', overdue: true });
    const lists = async (status: string) =>
      (await s.owner.agent.get(`/api/v1/invoices?status=${status}`).set(s.h).expect(200)).body.data
        .length;
    expect(await lists('overdue')).toBe(1);
    expect(await lists('outstanding')).toBe(1);
    expect(await lists('issued')).toBe(0);
    expect(
      (await s.owner.agent.get(`/api/v1/invoices?customerId=${s.customer.id}&status=all`).set(s.h))
        .body.data,
    ).toHaveLength(1);
  });

  it('voids a draft or unpaid invoice with a reason and turns its link off', async () => {
    const s = await setup();
    const draft = (await s.create().expect(201)).body;
    const issued = (
      await s.owner.agent
        .post(`/api/v1/invoices/${draft.id}/issue`)
        .set(s.h)
        .send({ version: draft.version })
        .expect(200)
    ).body;
    const voided = (
      await s.owner.agent
        .post(`/api/v1/invoices/${draft.id}/void`)
        .set(s.h)
        .send({ version: issued.invoice.version, reason: 'Wrong customer' })
        .expect(200)
    ).body;
    expect(voided).toMatchObject({
      lifecycle: 'void',
      status: 'void',
      voidReason: 'Wrong customer',
    });
    await anonymous()
      .post('/api/v1/public/invoices/view')
      .send({ token: tokenOf(issued.customerUrl) })
      .expect(404);
    await s.owner.agent
      .post(`/api/v1/invoices/${draft.id}/payments`)
      .set(s.h)
      .send(pay('1'))
      .expect(409);
  });

  it('invoices a job or one visit without billing twice', async () => {
    const s = await setup();
    const job = (
      await s.owner.agent
        .post('/api/v1/jobs')
        .set(s.h)
        .send({
          customerId: s.customer.id,
          serviceLocationId: s.location.id,
          title: 'Kitchen rewire',
          lines: [
            {
              itemType: 'service',
              name: 'Rewire',
              quantity: '1',
              unitPrice: '250',
              taxTreatment: 'taxable',
            },
          ],
        })
        .expect(201)
    ).body;
    const start = new Date(Date.now() + 86_400_000);
    const booked = (
      await s.owner.agent
        .post(`/api/v1/jobs/${job.id}/visits`)
        .set(s.h)
        .send({
          startAt: start.toISOString(),
          endAt: new Date(start.getTime() + 3_600_000).toISOString(),
        })
        .expect(201)
    ).body;
    const visitId = booked.visits[0].id;

    const visitInvoice = (
      await s.owner.agent
        .post(`/api/v1/jobs/${job.id}/invoices`)
        .set(s.h)
        .send({ visitId })
        .expect(201)
    ).body;
    expect(visitInvoice).toMatchObject({
      title: 'Kitchen rewire (visit 1)',
      visitId,
      job: { id: job.id, number: job.number },
      lines: [],
    });
    const again = await s.owner.agent
      .post(`/api/v1/jobs/${job.id}/invoices`)
      .set(s.h)
      .send({ visitId })
      .expect(409);
    expect(again.body.code).toBe('already_invoiced');
    await s.owner.agent.post(`/api/v1/jobs/${job.id}/invoices`).set(s.h).send({}).expect(409);

    await s.owner.agent
      .post(`/api/v1/invoices/${visitInvoice.id}/void`)
      .set(s.h)
      .send({ version: visitInvoice.version, reason: 'Bill the whole job instead' })
      .expect(200);
    const whole = (
      await s.owner.agent.post(`/api/v1/jobs/${job.id}/invoices`).set(s.h).send({}).expect(201)
    ).body;
    expect(whole).toMatchObject({ title: 'Kitchen rewire', total: '250.00', visitId: null });
    expect(whole.lines[0]).toMatchObject({ name: 'Rewire', quantity: '1' });
    const byJob = (
      await s.owner.agent.get(`/api/v1/invoices?jobId=${job.id}&status=all`).set(s.h).expect(200)
    ).body.data;
    expect(byJob).toHaveLength(2);
  });

  it('renders preview, issued and customer PDFs with the balance', async () => {
    const s = await setup();
    const draft = (await s.create().expect(201)).body;
    const binary = (r: request.Test) =>
      r.buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    const preview = await binary(
      s.owner.agent.get(`/api/v1/invoices/${draft.id}/pdf`).set(s.h),
    ).expect(200);
    expect(preview.headers['content-disposition']).toMatch(/INV-0001-preview\.pdf"$/);
    expect((preview.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    const issued = (
      await s.owner.agent
        .post(`/api/v1/invoices/${draft.id}/issue`)
        .set(s.h)
        .send({ version: draft.version })
        .expect(200)
    ).body;
    const pdf = await binary(s.owner.agent.get(`/api/v1/invoices/${draft.id}/pdf`).set(s.h)).expect(
      200,
    );
    expect(pdf.headers['content-disposition']).toMatch(/INV-0001\.pdf"$/);
    const customer = await binary(
      anonymous()
        .post('/api/v1/public/invoices/pdf')
        .send({ token: tokenOf(issued.customerUrl) }),
    ).expect(200);
    expect((customer.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('enforces permissions: dispatchers read, technicians cannot, finance records payments', async () => {
    const s = await setup();
    const draft = (await s.create().expect(201)).body;
    const dispatcher = await s.owner.addMember('dispatcher');
    const technician = await s.owner.addMember('technician');
    const finance = await s.owner.addMember('finance');
    await dispatcher.agent.get(`/api/v1/invoices/${draft.id}`).set(s.h).expect(200);
    await dispatcher.agent
      .post(`/api/v1/invoices/${draft.id}/issue`)
      .set(s.h)
      .send({ version: draft.version })
      .expect(403);
    await technician.agent.get('/api/v1/invoices').set(s.h).expect(403);
    const { invoice } = (
      await finance.agent
        .post(`/api/v1/invoices/${draft.id}/issue`)
        .set(s.h)
        .send({ version: draft.version })
        .expect(200)
    ).body;
    await finance.agent
      .post(`/api/v1/invoices/${invoice.id}/payments`)
      .set(s.h)
      .send(pay('100'))
      .expect(201);
    await dispatcher.agent
      .post(`/api/v1/invoices/${invoice.id}/payments`)
      .set(s.h)
      .send(pay('1'))
      .expect(403);
  });
});
