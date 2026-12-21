import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

const hoursFromNow = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

interface Group {
  kind: string;
  count: number;
  totals: { currency: string; amount: string }[];
  items: {
    id: string;
    number: string;
    title: string;
    customerName: string;
    amount: { currency: string; amount: string } | null;
    draftInvoiceId: string | null;
    path: string;
  }[];
}

describe('[REP-001] needs-attention queue', () => {
  let app: INestApplication;
  let sql: pg.Client;
  const { ownerWithOrg } = fixtures(
    () => app,
    () => sql,
  );

  beforeAll(async () => {
    app = await createTestApp();
    sql = new pg.Client({ connectionString: inject('databaseUrls').migrator });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.end();
    await app.close();
  });

  /** Changes a row as time passing would, past the guards that stop the app doing so. */
  async function backdate(table: string, set: string, id: string) {
    await sql.query('begin');
    try {
      await sql.query(`alter table ${table} disable trigger user`);
      await sql.query(`update ${table} set ${set} where id = $1`, [id]);
      await sql.query(`alter table ${table} enable trigger user`);
      await sql.query('commit');
    } catch (error) {
      await sql.query('rollback');
      throw error;
    }
  }

  it('lists the loose ends oldest first, with amounts, and only what each role may see', async () => {
    const owner = await ownerWithOrg();
    await sql.query(
      `update organizations set timezone = 'UTC', default_currency = 'USD' where id = $1`,
      [owner.organizationId],
    );
    const h = { 'X-Organization-Id': owner.organizationId };
    const post = async (path: string, body: object, status = 201) =>
      (await owner.agent.post(`/api/v1${path}`).set(h).send(body).expect(status)).body;
    const customer = await post('/customers', {
      customerType: 'business',
      companyName: 'Harbour Hotels',
    });
    const location = await post(`/customers/${customer.id}/locations`, {
      line1: '1 Quay Street',
      city: 'Boston',
      countryCode: 'US',
    });
    const line = (price: string) => ({
      itemType: 'service',
      name: 'Work',
      quantity: '1',
      unitPrice: price,
      taxTreatment: 'exempt',
    });
    const job = (title: string, price: string) =>
      post('/jobs', {
        customerId: customer.id,
        serviceLocationId: location.id,
        title,
        lines: [line(price)],
      });

    const empty = (await owner.agent.get('/api/v1/insights/attention').set(h).expect(200)).body;
    expect(empty.groups).toEqual([]);

    // Unbilled: one completed job never invoiced, one with only a draft, one billed in full.
    const forgotten = await job('Boiler service', '400');
    const drafted = await job('Pump repair', '250');
    const billed = await job('Filter change', '90');
    const draft = await post(`/jobs/${drafted.id}/invoices`, {});
    const full = await post(`/jobs/${billed.id}/invoices`, {});
    await post(`/invoices/${full.id}/issue`, { version: full.version }, 200);
    await backdate(
      'jobs',
      `status = 'completed', status_changed_at = now() - interval '10 days'`,
      forgotten.id,
    );
    await backdate(
      'jobs',
      `status = 'completed', status_changed_at = now() - interval '2 days'`,
      drafted.id,
    );
    await backdate('jobs', `status = 'completed'`, billed.id);

    // Visits: one left open after it ended, one coming up with nobody on it.
    const tech = await owner.addMember('technician', 'Tess Tech');
    const visitJob = await job('Roof survey', '0');
    await post(`/jobs/${visitJob.id}/visits`, {
      startAt: hoursFromNow(-6),
      endAt: hoursFromNow(-5),
      assigneeIds: [tech.userId],
    });
    await post(`/jobs/${visitJob.id}/visits`, {
      startAt: hoursFromNow(-1.5),
      endAt: hoursFromNow(-1),
      assigneeIds: [tech.userId],
    }); // ended an hour ago: not yet a loose end
    await post(`/jobs/${visitJob.id}/visits`, {
      startAt: hoursFromNow(48),
      endAt: hoursFromNow(49),
    });
    await post(`/jobs/${visitJob.id}/visits`, {
      startAt: hoursFromNow(24 * 10),
      endAt: hoursFromNow(24 * 10 + 1),
    }); // too far ahead to need someone yet

    // An overdue invoice with a part payment.
    const late = await post('/invoices', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Annual contract',
      lines: [line('300')],
    });
    await post(`/invoices/${late.id}/issue`, { version: late.version }, 200);
    await post(`/invoices/${late.id}/payments`, {
      amount: '100',
      method: 'cash',
      receivedOn: new Date().toISOString().slice(0, 10),
      idempotencyKey: crypto.randomUUID(),
    });
    await backdate('invoices', `issue_date = '2019-12-01', due_date = '2020-01-01'`, late.id);

    // Quotes: one sent a week ago with no answer, one sent today.
    const quote = async (title: string) => {
      const q = await post('/quotes', {
        customerId: customer.id,
        serviceLocationId: location.id,
        title,
        lines: [line('1200')],
      });
      await post(`/quotes/${q.id}/send`, { version: q.version }, 200);
      return q as { id: string };
    };
    const quiet = await quote('New boiler');
    await quote('Radiator swap');
    await backdate('quotes', `status_changed_at = now() - interval '7 days'`, quiet.id);

    // Requests: one untouched for two days, one fresh, one with a follow-up due today.
    const lead = (title: string, followUpOn: string | null = null) =>
      post('/requests', { customerId: customer.id, title, source: 'phone', followUpOn });
    const stale = await lead('Leaking tap');
    await lead('Fresh enquiry');
    const followUp = await lead('Call back about quote', new Date().toISOString().slice(0, 10));
    await backdate('requests', `created_at = now() - interval '2 days'`, stale.id);
    await backdate('requests', `status = 'contacted'`, followUp.id);

    const get = async (agent = owner.agent) =>
      (await agent.get('/api/v1/insights/attention').set(h).expect(200)).body as {
        groups: Group[];
      };
    const { groups } = await get();
    expect(groups.map((g) => g.kind)).toEqual([
      'unbilled_job',
      'unclosed_visit',
      'overdue_invoice',
      'quiet_quote',
      'waiting_request',
      'unassigned_visit',
    ]);
    const group = (kind: string) => groups.find((g) => g.kind === kind)!;

    const unbilled = group('unbilled_job');
    expect(unbilled.count).toBe(2);
    expect(unbilled.totals).toEqual([{ currency: 'USD', amount: '650.00' }]);
    expect(unbilled.items).toEqual([
      expect.objectContaining({
        id: forgotten.id,
        customerName: 'Harbour Hotels',
        amount: { currency: 'USD', amount: '400.00' },
        draftInvoiceId: null,
        path: `/app/jobs/${forgotten.id}`,
      }),
      expect.objectContaining({ id: drafted.id, draftInvoiceId: draft.id }),
    ]);

    expect(group('unclosed_visit')).toMatchObject({ count: 1 });
    expect(group('unclosed_visit').items[0]!.path).toBe(`/app/jobs/${visitJob.id}`);
    expect(group('overdue_invoice')).toMatchObject({
      count: 1,
      totals: [{ currency: 'USD', amount: '200.00' }],
    });
    expect(group('overdue_invoice').items[0]!.path).toBe(`/app/invoices/${late.id}`);
    expect(group('quiet_quote')).toMatchObject({
      count: 1,
      totals: [{ currency: 'USD', amount: '1200.00' }],
    });
    expect(group('quiet_quote').items[0]!).toMatchObject({ title: 'New boiler' });
    const waiting = group('waiting_request');
    expect(waiting.count).toBe(2);
    expect(waiting.totals).toEqual([]);
    expect(waiting.items.map((i) => i.title)).toEqual(['Leaking tap', 'Call back about quote']);
    expect(group('unassigned_visit').count).toBe(1);

    // One group in full.
    const one = (
      await owner.agent
        .get('/api/v1/insights/attention?kind=waiting_request&limit=1')
        .set(h)
        .expect(200)
    ).body as { groups: Group[] };
    expect(one.groups).toHaveLength(1);
    expect(one.groups[0]!).toMatchObject({ kind: 'waiting_request', count: 2 });
    expect(one.groups[0]!.items).toHaveLength(1);
    await owner.agent.get('/api/v1/insights/attention?kind=nonsense').set(h).expect(422);

    // Settling the loose end takes it off the list.
    await post(`/invoices/${draft.id}/issue`, { version: draft.version }, 200);
    expect((await get()).groups.find((g) => g.kind === 'unbilled_job')!.count).toBe(1);

    // Each role sees only the groups it can read and act on.
    const kinds = async (agent: typeof owner.agent) => (await get(agent)).groups.map((g) => g.kind);
    expect(await kinds(tech.agent)).toEqual([]);
    const finance = await owner.addMember('finance');
    expect(await kinds(finance.agent)).not.toContain('waiting_request');
    expect(await kinds(finance.agent)).toContain('overdue_invoice');
    const dispatcher = await owner.addMember('dispatcher');
    await sql.query(
      `delete from role_permissions where role_id = $1 and permission_key = 'invoice.read'`,
      [owner.roleId('dispatcher')],
    );
    const dispatch = await kinds(dispatcher.agent);
    expect(dispatch).toContain('unclosed_visit');
    expect(dispatch).not.toContain('unbilled_job');
    expect(dispatch).not.toContain('overdue_invoice');

    // Another organization's loose ends never count.
    const other = await ownerWithOrg();
    const theirs = (
      await other.agent
        .get('/api/v1/insights/attention')
        .set({ 'X-Organization-Id': other.organizationId })
        .expect(200)
    ).body;
    expect(theirs.groups).toEqual([]);
  });
});
