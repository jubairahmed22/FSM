import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[REQ-005] lead source and follow-up due date', () => {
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

  async function setup() {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    // Far from UTC, so "today" depends on the organization's zone, not the server's.
    await sql.query(`update organizations set timezone = 'Pacific/Kiritimati' where id = $1`, [
      owner.organizationId,
    ]);
    const days = await sql.query(
      `select (d - 1)::text as yesterday, d::text as today, (d + 1)::text as tomorrow
         from (select (now() at time zone 'Pacific/Kiritimati')::date as d) x`,
    );
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Lena', lastName: 'Lead' })
        .expect(201)
    ).body;
    const create = async (title: string, source: string, followUpOn: string | null) =>
      (
        await owner.agent
          .post('/api/v1/requests')
          .set(h)
          .send({ customerId: customer.id, title, source, followUpOn })
          .expect(201)
      ).body;
    return {
      owner,
      h,
      create,
      ...(days.rows[0] as { yesterday: string; today: string; tomorrow: string }),
    };
  }

  it('records a follow-up date, flags overdue open requests and filters by it', async () => {
    const s = await setup();
    const late = await s.create('Late callback', 'phone', s.yesterday);
    const dueToday = await s.create('Call today', 'referral', s.today);
    const later = await s.create('Call next week', 'phone', s.tomorrow);
    const none = await s.create('No follow-up', 'website', null);
    expect(late).toMatchObject({ followUpOn: s.yesterday, followUpOverdue: true });
    expect(dueToday).toMatchObject({ followUpOn: s.today, followUpOverdue: false });
    expect(none).toMatchObject({ followUpOn: null, followUpOverdue: false });

    // Moving the date on clears the flag; the change is audited like any edit.
    const moved = await s.owner.agent
      .patch(`/api/v1/requests/${later.id}`)
      .set(s.h)
      .send({ followUpOn: s.yesterday, version: later.version })
      .expect(200);
    expect(moved.body.followUpOverdue).toBe(true);
    const audit = await sql.query(
      `select metadata from audit_events where entity_id = $1 and action = 'request.updated'`,
      [later.id],
    );
    expect(audit.rows[0].metadata.changed).toEqual(['followUpOn']);

    // A declined lead is no longer chased, whatever its date.
    await s.owner.agent
      .post(`/api/v1/requests/${moved.body.id}/status`)
      .set(s.h)
      .send({ status: 'declined', version: moved.body.version, reason: 'Went elsewhere' })
      .expect(200);

    const list = async (query: string) =>
      (await s.owner.agent.get(`/api/v1/requests?${query}`).set(s.h).expect(200)).body.data.map(
        (r: { title: string }) => r.title,
      );
    expect(await list('followUp=overdue')).toEqual(['Late callback']);
    expect((await list('followUp=due')).sort()).toEqual(['Call today', 'Late callback']);
    expect((await list('source=phone&status=all')).sort()).toEqual([
      'Call next week',
      'Late callback',
    ]);

    const counts = (await s.owner.agent.get('/api/v1/requests/counts').set(s.h).expect(200)).body;
    expect(counts).toMatchObject({ followUpsDue: 2, followUpsOverdue: 1 });
  });

  it('reports requests grouped by source with overdue follow-ups, and exports the same rows', async () => {
    const s = await setup();
    await s.create('Phone one', 'phone', s.yesterday);
    await s.create('Phone two', 'phone', null);
    const referral = await s.create('Referral', 'referral', s.yesterday);
    await s.owner.agent
      .post(`/api/v1/requests/${referral.id}/status`)
      .set(s.h)
      .send({ status: 'closed', version: referral.version, reason: 'Duplicate enquiry' })
      .expect(200);

    const report = (await s.owner.agent.get('/api/v1/insights/requests').set(s.h).expect(200)).body;
    expect(report.total).toBe(3);
    expect(report.bySource).toEqual([
      { source: 'phone', count: 2, open: 2, converted: 0, lost: 0, followUpsOverdue: 1 },
      { source: 'referral', count: 1, open: 0, converted: 0, lost: 1, followUpsOverdue: 0 },
    ]);
    expect(report.rows.map((r: { title: string }) => r.title)).toEqual([
      'Phone one',
      'Phone two',
      'Referral',
    ]);

    const overdue = (
      await s.owner.agent.get('/api/v1/insights/requests?followUp=overdue').set(s.h).expect(200)
    ).body;
    expect(overdue.rows.map((r: { title: string }) => r.title)).toEqual(['Phone one']);
    const bySource = (
      await s.owner.agent
        .get(`/api/v1/insights/requests?source=referral&from=${s.today}&to=${s.today}`)
        .set(s.h)
        .expect(200)
    ).body;
    expect(bySource.total).toBe(1);

    const csv = await s.owner.agent
      .get('/api/v1/insights/requests/export?status=open')
      .set(s.h)
      .expect(200);
    const lines = csv.text.trim().split(/\r?\n/);
    expect(lines[0]).toBe(
      'id,number,title,customer,source,status,assigned_to,received,timezone,follow_up_on,follow_up_overdue',
    );
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain(`,phone,new,,`);
    expect(lines[1]).toContain(`Pacific/Kiritimati,${s.yesterday},yes`);

    const tech = await s.owner.addMember('technician');
    await tech.agent.get('/api/v1/insights/requests').set(s.h).expect(403);
  });
});
