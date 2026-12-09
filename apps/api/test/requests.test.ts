import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[REQ-001][REQ-002] requests', () => {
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
    const customer = await owner.agent
      .post('/api/v1/customers')
      .set(h)
      .send({
        customerType: 'individual',
        firstName: 'Rita',
        lastName: 'Request',
      })
      .expect(201);
    const location = await owner.agent
      .post(`/api/v1/customers/${customer.body.id}/locations`)
      .set(h)
      .send({ line1: '9 Elm St', city: 'Leeds', countryCode: 'GB' })
      .expect(201);
    return { owner, h, customer: { ...customer.body, locations: [location.body] } };
  }

  const create = (s: Awaited<ReturnType<typeof setup>>, extra: object = {}) =>
    s.owner.agent
      .post('/api/v1/requests')
      .set(s.h)
      .send({ customerId: s.customer.id, title: 'Leaking radiator', source: 'phone', ...extra });

  it('numbers requests per organization and records creator and time', async () => {
    const s = await setup();
    const first = await create(s, {
      serviceLocationId: s.customer.locations[0].id,
      preferredDate: '2026-12-20',
      preferredWindow: 'morning',
      description: 'Drips under the valve.',
    }).expect(201);
    expect(first.body).toMatchObject({
      number: 'REQ-0001',
      status: 'new',
      customer: { id: s.customer.id, name: 'Rita Request' },
      serviceLocation: { label: '9 Elm St, Leeds' },
      preferredDate: '2026-12-20',
      createdBy: { name: 'Olive Owner' },
    });
    const second = await create(s).expect(201);
    expect(second.body.number).toBe('REQ-0002');

    const other = await setup();
    expect((await create(other).expect(201)).body.number).toBe('REQ-0001');

    const timeline = await s.owner.agent
      .get(`/api/v1/customers/${s.customer.id}/timeline`)
      .set(s.h)
      .expect(200);
    expect(timeline.body.data.map((e: { body: string }) => e.body)).toContain('request.created');
  });

  it('validates the customer, location, category and assignee', async () => {
    const s = await setup();
    const other = await setup();
    let res = await create(s, { serviceLocationId: other.customer.locations[0].id }).expect(422);
    expect(res.body.errors[0].path).toBe('body.serviceLocationId');
    res = await create(s, { assigneeUserId: other.owner.userId }).expect(422);
    expect(res.body.errors[0].path).toBe('body.assigneeUserId');
    res = await s.owner.agent
      .post('/api/v1/requests')
      .set(s.h)
      .send({ customerId: other.customer.id, title: 'X', source: 'phone' })
      .expect(422);
    expect(res.body.errors[0].path).toBe('body.customerId');
    res = await create(s, { title: '' }).expect(422);
    expect(res.body.errors[0].path).toBe('body.title');
    // Public form requests only arrive through the public endpoint.
    await create(s, { source: 'public_form' }).expect(422);
  });

  it('follows the lifecycle and needs reasons and permission to reopen', async () => {
    const s = await setup();
    let req = (await create(s).expect(201)).body;
    const move = (status: string, extra: object = {}, agent = s.owner.agent) =>
      agent
        .post(`/api/v1/requests/${req.id}/status`)
        .set(s.h)
        .send({ status, version: req.version, ...extra });

    req = (await move('contacted').expect(200)).body;
    expect(req.status).toBe('contacted');
    let res = await move('quoted').expect(409);
    expect(res.body).toMatchObject({ code: 'invalid_transition', reason: 'conversion_only' });
    res = await move('declined').expect(422);
    expect(res.body.errors[0].path).toBe('body.reason');
    req = (await move('declined', { reason: 'Out of area' }).expect(200)).body;

    const dispatcher = await s.owner.addMember('dispatcher');
    await move('new', { reason: 'Customer called back' }, dispatcher.agent).expect(403);
    req = (await move('new', { reason: 'Customer called back' }).expect(200)).body;
    expect(req.status).toBe('new');

    const stale = await s.owner.agent
      .post(`/api/v1/requests/${req.id}/status`)
      .set(s.h)
      .send({ status: 'closed', version: req.version - 1, reason: 'x' })
      .expect(409);
    expect(stale.body.code).toBe('edit_conflict');

    const audit = await sql.query(
      `select action, metadata from audit_events where entity_id = $1 order by id`,
      [req.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual([
      'request.created',
      'request.status_changed',
      'request.status_changed',
      'request.reopened',
    ]);
    expect(audit.rows[2].metadata).toMatchObject({
      from: 'contacted',
      to: 'declined',
      reason: 'Out of area',
    });
  });

  it('assigns, filters and counts committed state', async () => {
    const s = await setup();
    const dispatcher = await s.owner.addMember('dispatcher', 'Dee Dispatcher');
    const a = (await create(s, { title: 'Boiler' }).expect(201)).body;
    const b = (await create(s, { title: 'Drain' }).expect(201)).body;
    await create(s, { title: 'Tap' }).expect(201);

    const assigned = await s.owner.agent
      .patch(`/api/v1/requests/${a.id}`)
      .set(s.h)
      .send({ assigneeUserId: dispatcher.userId, version: a.version })
      .expect(200);
    expect(assigned.body.assignee).toEqual({ id: dispatcher.userId, name: 'Dee Dispatcher' });
    await s.owner.agent
      .post(`/api/v1/requests/${b.id}/status`)
      .set(s.h)
      .send({ status: 'closed', version: b.version, reason: 'Duplicate' })
      .expect(200);

    const mine = await dispatcher.agent.get('/api/v1/requests?assignee=me').set(s.h).expect(200);
    expect(mine.body.data.map((r: { title: string }) => r.title)).toEqual(['Boiler']);
    const open = await s.owner.agent.get('/api/v1/requests').set(s.h).expect(200);
    expect(open.body.data.map((r: { title: string }) => r.title)).toEqual(['Tap', 'Boiler']);
    const search = await s.owner.agent
      .get('/api/v1/requests?status=all&q=drain')
      .set(s.h)
      .expect(200);
    expect(search.body.data).toHaveLength(1);

    const page1 = await s.owner.agent
      .get('/api/v1/requests?status=all&limit=2')
      .set(s.h)
      .expect(200);
    const page2 = await s.owner.agent
      .get(`/api/v1/requests?status=all&limit=2&cursor=${page1.body.nextCursor}`)
      .set(s.h)
      .expect(200);
    expect([...page1.body.data, ...page2.body.data].map((r: { title: string }) => r.title)).toEqual(
      ['Tap', 'Drain', 'Boiler'],
    );
    expect(page2.body.nextCursor).toBeNull();

    const counts = await s.owner.agent.get('/api/v1/requests/counts').set(s.h).expect(200);
    expect(counts.body).toMatchObject({
      open: 2,
      unassignedOpen: 1,
      byStatus: { new: 2, closed: 1 },
    });
  });

  it('a rolled-back request does not consume a number', async () => {
    const s = await setup();
    // Fails validation after numbering would have happened if checks were out of order.
    await create(s, { serviceCategoryId: '0193a1b2-0000-7000-8000-000000000001' }).expect(422);
    expect((await create(s).expect(201)).body.number).toBe('REQ-0001');
  });
});
