import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
/** Wide enough to hold "today" in any timezone. */
const aroundToday = { from: day(-1), to: day(1) };

describe('[REP-001] [REP-002] dashboard and reports', () => {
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

  async function setup(timezone = 'America/New_York') {
    const owner = await ownerWithOrg();
    await sql.query(
      `update organizations set timezone = $2, default_currency = 'USD' where id = $1`,
      [owner.organizationId, timezone],
    );
    const h = { 'X-Organization-Id': owner.organizationId };
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'business', companyName: 'Harbour Hotels' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '1 Quay Street', city: 'Boston', countryCode: 'US' })
        .expect(201)
    ).body;
    const job = async (title: string) =>
      (
        await owner.agent
          .post('/api/v1/jobs')
          .set(h)
          .send({ customerId: customer.id, serviceLocationId: location.id, title })
          .expect(201)
      ).body;
    const get = (path: string, query: Record<string, string> = {}) =>
      owner.agent.get(`/api/v1${path}?${new URLSearchParams(query)}`).set(h);
    return { owner, h, customer, location, job, get };
  }

  it('counts visits by local day and reconciles the dashboard, report and CSV', async () => {
    const s = await setup('America/New_York');
    const tech = await s.owner.addMember('technician', 'Tess Tech');
    const job = await s.job('Kitchen extract fans');
    const visits = async (body: object) =>
      (await s.owner.agent.post(`/api/v1/jobs/${job.id}/visits`).set(s.h).send(body).expect(201))
        .body.visits as { id: string; version: number; startAt: string | null }[];

    // 03:30 UTC on 1 March is still 28 February in New York.
    await visits({
      startAt: '2027-03-01T03:30:00Z',
      endAt: '2027-03-01T04:30:00Z',
      assigneeIds: [tech.userId],
    });
    await visits({
      startAt: '2027-03-01T14:00:00Z',
      endAt: '2027-03-01T16:00:00Z',
      assigneeIds: [tech.userId],
    });
    let all = await visits({ startAt: '2027-03-02T14:00:00Z', endAt: '2027-03-02T15:00:00Z' });
    const toCancel = all.find((v) => v.startAt === '2027-03-02T14:00:00.000Z')!;
    await s.owner.agent
      .post(`/api/v1/visits/${toCancel.id}/cancel`)
      .set(s.h)
      .send({ version: toCancel.version, reason: 'Hotel closed' })
      .expect(200);
    all = await visits({ startAt: null, endAt: null });
    expect(all).toHaveLength(4);

    const march = { from: '2027-03-01', to: '2027-03-31' };
    const dashboard = (await s.get('/insights/dashboard', march).expect(200)).body;
    expect(dashboard).toMatchObject({
      range: march,
      timezone: 'America/New_York',
      work: { scheduledVisits: 1, unassignedVisits: 1, jobsToSchedule: 0 },
    });

    const report = (await s.get('/insights/visits', march).expect(200)).body;
    expect(report).toMatchObject({ range: march, total: 1, truncated: false });
    expect(report.rows).toEqual([
      expect.objectContaining({
        jobNumber: job.number,
        customerName: 'Harbour Hotels',
        status: 'scheduled',
        startAt: '2027-03-01T14:00:00.000Z',
        assignees: ['Tess Tech'],
      }),
    ]);
    const february = (
      await s.get('/insights/visits', { from: '2027-02-01', to: '2027-02-28' }).expect(200)
    ).body;
    expect(february.rows.map((r: { startAt: string }) => r.startAt)).toEqual([
      '2027-03-01T03:30:00.000Z',
    ]);
    const cancelled = (
      await s.get('/insights/visits', { ...march, status: 'cancelled' }).expect(200)
    ).body;
    expect(cancelled.total).toBe(1);

    const unassigned = (
      await s.get('/insights/visits', { status: 'open', assignment: 'unassigned' }).expect(200)
    ).body;
    expect(unassigned).toMatchObject({ range: null, total: dashboard.work.unassignedVisits });
    expect(unassigned.rows[0]).toMatchObject({ status: 'unscheduled', startAt: null });

    // The export has exactly the report's rows, in local time, and is audited.
    const csv = await s.get('/insights/visits/export', march).expect(200);
    expect(csv.headers['content-type']).toMatch(/^text\/csv/);
    expect(csv.headers['content-disposition']).toContain('visits-2027-03-01-to-2027-03-31.csv');
    const lines = csv.text.trim().split('\r\n');
    expect(lines[0]).toBe('id,job_number,job_title,customer,status,start,end,timezone,assigned_to');
    expect(lines).toHaveLength(report.total + 1);
    expect(lines[1]).toContain(',2027-03-01 09:00,2027-03-01 11:00,America/New_York,Tess Tech');
    const audit = await sql.query(
      `select metadata from audit_events where organization_id = $1 and action = 'insights.exported'`,
      [s.owner.organizationId],
    );
    expect(audit.rows[0].metadata).toMatchObject({
      report: 'visits',
      rowCount: 1,
      filters: { from: '2027-03-01', to: '2027-03-31', status: 'active' },
    });

    // Jobs: created today, one job, three visits that are not cancelled.
    const jobs = (await s.get('/insights/jobs', aroundToday).expect(200)).body;
    expect(jobs.rows).toEqual([
      expect.objectContaining({ number: job.number, visitCount: 3, priority: 'normal' }),
    ]);
  });

  it('builds the quote pipeline and approval rate from the sent cohort', async () => {
    const s = await setup('UTC');
    const quote = async (title: string, price: string) =>
      (
        await s.owner.agent
          .post('/api/v1/quotes')
          .set(s.h)
          .send({
            customerId: s.customer.id,
            serviceLocationId: s.location.id,
            title,
            lines: [
              {
                itemType: 'service',
                name: 'Work',
                quantity: '1',
                unitPrice: price,
                taxTreatment: 'taxable',
              },
            ],
          })
          .expect(201)
      ).body;
    await quote('Draft only', '40');
    const sent = await quote('Fan replacement', '250');
    const another = await quote('Duct clean', '120');
    const send = async (q: { id: string; version: number }) =>
      (
        await s.owner.agent
          .post(`/api/v1/quotes/${q.id}/send`)
          .set(s.h)
          .send({ version: q.version })
          .expect(200)
      ).body;
    const first = await send(sent);
    await send(another);
    await anonymous()
      .post('/api/v1/public/quotes/respond')
      .send({
        token: first.customerUrl.split('#')[1],
        revision: 1,
        action: 'approve',
        name: 'Hotel Manager',
      })
      .expect(200);

    const { quotes } = (await s.get('/insights/dashboard', aroundToday).expect(200)).body;
    expect(quotes).toEqual({
      draft: { count: 1, totals: [{ currency: 'USD', amount: '40.00' }] },
      awaiting: { count: 1, totals: [{ currency: 'USD', amount: '120.00' }] },
      approved: { count: 1, totals: [{ currency: 'USD', amount: '250.00' }] },
      sent: 2,
      won: 1,
      approvalRate: 0.5,
    });
    const won = (await s.get('/insights/quotes', { ...aroundToday, status: 'won' }).expect(200))
      .body;
    expect(won).toMatchObject({
      total: quotes.won,
      totals: [{ currency: 'USD', count: 1, amount: '250.00' }],
    });
    expect(won.rows[0]).toMatchObject({ title: 'Fan replacement', status: 'approved' });
    expect(won.rows[0].firstSentAt).not.toBeNull();
    // Drafts never sent have no send date, so they appear only without dates.
    const everything = (await s.get('/insights/quotes').expect(200)).body;
    expect(everything.total).toBe(3);
    const inRange = (await s.get('/insights/quotes', aroundToday).expect(200)).body;
    expect(inRange.total).toBe(quotes.sent);
  });

  it('sums issued invoices and balances per currency, including overdue', async () => {
    const s = await setup('UTC');
    const invoice = async (price: string) => {
      const draft = (
        await s.owner.agent
          .post('/api/v1/invoices')
          .set(s.h)
          .send({
            customerId: s.customer.id,
            serviceLocationId: s.location.id,
            title: `Service ${price}`,
            lines: [
              {
                itemType: 'service',
                name: 'Labour',
                quantity: '1',
                unitPrice: price,
                taxTreatment: 'taxable',
              },
            ],
          })
          .expect(201)
      ).body;
      await s.owner.agent
        .post(`/api/v1/invoices/${draft.id}/issue`)
        .set(s.h)
        .send({ version: draft.version })
        .expect(200);
      return draft as { id: string };
    };
    const paidInPart = await invoice('100');
    const overdue = await invoice('80');
    await s.owner.agent
      .post('/api/v1/invoices')
      .set(s.h)
      .send({
        customerId: s.customer.id,
        serviceLocationId: s.location.id,
        title: 'Still a draft',
        lines: [
          {
            itemType: 'service',
            name: 'X',
            quantity: '1',
            unitPrice: '5',
            taxTreatment: 'taxable',
          },
        ],
      })
      .expect(201);
    await s.owner.agent
      .post(`/api/v1/invoices/${paidInPart.id}/payments`)
      .set(s.h)
      .send({
        amount: '30',
        method: 'cash',
        receivedOn: day(0),
        idempotencyKey: randomUUID(),
      })
      .expect(201);
    // Make one invoice an old, overdue one, as time passing would.
    await sql.query('begin');
    try {
      await sql.query('alter table invoices disable trigger user');
      await sql.query(
        `update invoices set issue_date = '2019-12-01', due_date = '2020-01-01' where id = $1`,
        [overdue.id],
      );
      await sql.query('alter table invoices enable trigger user');
      await sql.query('commit');
    } catch (error) {
      await sql.query('rollback');
      throw error;
    }

    const { invoices } = (await s.get('/insights/dashboard', aroundToday).expect(200)).body;
    expect(invoices).toEqual({
      // Only the invoice issued today is in the range.
      issued: { count: 1, totals: [{ currency: 'USD', amount: '100.00' }] },
      outstanding: { count: 2, totals: [{ currency: 'USD', amount: '150.00' }] },
      overdue: { count: 1, totals: [{ currency: 'USD', amount: '80.00' }] },
    });

    const outstanding = (await s.get('/insights/invoices', { status: 'outstanding' }).expect(200))
      .body;
    expect(outstanding.totals).toEqual([
      { currency: 'USD', count: 2, total: '180.00', paid: '30.00', balance: '150.00' },
    ]);
    expect(outstanding.rows.map((r: { status: string }) => r.status).sort()).toEqual([
      'overdue',
      'partially_paid',
    ]);
    const all = (await s.get('/insights/invoices').expect(200)).body;
    expect(all.total).toBe(3);
    const csv = await s.get('/insights/invoices/export', { status: 'overdue' }).expect(200);
    const lines = csv.text.trim().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(',overdue,USD,80.00,0.00,80.00,');
  });

  it('shows each role only what it may read, and validates ranges', async () => {
    const s = await setup('UTC');
    const tech = await s.owner.addMember('technician');
    await tech.agent.get('/api/v1/insights/dashboard').set(s.h).expect(403);
    await tech.agent.get('/api/v1/insights/visits').set(s.h).expect(403);

    // A dispatcher whose role cannot read invoices in this organization.
    const dispatcher = await s.owner.addMember('dispatcher');
    await sql.query(
      `delete from role_permissions where role_id = $1 and permission_key = 'invoice.read'`,
      [s.owner.roleId('dispatcher')],
    );
    const seen = (await dispatcher.agent.get('/api/v1/insights/dashboard').set(s.h).expect(200))
      .body;
    expect(seen.work).not.toBeNull();
    expect(seen.quotes).not.toBeNull();
    expect(seen.invoices).toBeNull();
    await dispatcher.agent.get('/api/v1/insights/invoices').set(s.h).expect(403);
    await dispatcher.agent.get('/api/v1/insights/jobs/export').set(s.h).expect(403);

    const finance = await s.owner.addMember('finance');
    const money = (await finance.agent.get('/api/v1/insights/dashboard').set(s.h).expect(200)).body;
    expect(money.requests).toBeNull(); // finance cannot read requests
    expect(money.invoices).not.toBeNull();
    await finance.agent.get('/api/v1/insights/invoices').set(s.h).expect(200);

    const half = await s.get('/insights/visits', { from: '2027-03-01' }).expect(422);
    expect(half.body.errors[0].path).toBe('query.to');
    const backwards = await s
      .get('/insights/visits', { from: '2027-03-02', to: '2027-03-01' })
      .expect(422);
    expect(backwards.body.errors[0].path).toBe('query.to');
    await s.get('/insights/visits', { from: '2026-01-01', to: '2027-01-02' }).expect(422);

    // Without dates the dashboard covers this calendar month.
    const month = (await s.get('/insights/dashboard').expect(200)).body;
    expect(month.range.from).toMatch(/-01$/);
    expect(month.range.from <= day(0) && day(0) <= month.range.to).toBe(true);

    // Another organization's records never count.
    const other = await setup('UTC');
    await other.job('Elsewhere');
    const mine = (await s.get('/insights/jobs').expect(200)).body;
    expect(mine.total).toBe(0);
  });
});
