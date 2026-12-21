import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[REQ-006] request acknowledgement email', () => {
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

  const submission = (extra: object = {}) => ({
    name: 'Robin Receipt',
    email: 'Robin@Example.test',
    addressLine1: '7 Brook Road',
    city: 'Leeds',
    description: 'Radiator cold at the top',
    preferredDate: '2030-03-04',
    preferredWindow: 'afternoon',
    ...extra,
  });

  async function setup() {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const form = await owner.agent.post('/api/v1/request-forms').set(h).send({}).expect(201);
    const submit = (extra: object = {}) =>
      request(app.getHttpServer())
        .post(`/api/v1/public/request-forms/${form.body.token}/requests`)
        .send(submission(extra))
        .expect(202);
    const latest = async () => {
      const list = await owner.agent.get('/api/v1/requests').set(h).expect(200);
      const detail = await owner.agent
        .get(`/api/v1/requests/${list.body.data[0].id}`)
        .set(h)
        .expect(200);
      return detail.body;
    };
    return { owner, h, submit, latest };
  }

  const outboxFor = (requestId: string) =>
    sql.query<{ event_type: string; payload: Record<string, unknown> }>(
      `select event_type, payload from outbox_events where aggregate_id = $1 and event_type = 'request.acknowledgement_requested'`,
      [requestId],
    );

  it('queues one receipt to the address typed, with the number and the preferred time', async () => {
    const s = await setup();
    await s.submit();
    const r = await s.latest();
    expect(r.acknowledgement).toMatchObject({ status: 'queued', suppressReason: null });

    const events = await outboxFor(r.id);
    expect(events.rows).toHaveLength(1);
    expect(events.rows[0]!.event_type).toBe('request.acknowledgement_requested');
    expect(events.rows[0]!.payload).toMatchObject({
      to: 'robin@example.test',
      organizationDisplayName: 'Acme Heating',
      customerName: 'Robin Receipt',
      requestNumber: r.number,
      title: 'Radiator cold at the top',
      preferredWindow: 'Afternoon',
    });
    expect(events.rows[0]!.payload.preferredDate).toMatch(/2030/);

    const log = await s.owner.agent
      .get('/api/v1/notifications?template=request_acknowledgement')
      .set(s.h)
      .expect(200);
    expect(log.body.data).toHaveLength(1);
    expect(log.body.data[0]).toMatchObject({
      status: 'queued',
      entity: { type: 'request', id: r.id },
    });

    // Requests the team types in get no receipt.
    const typed = await s.owner.agent
      .post('/api/v1/requests')
      .set(s.h)
      .send({ customerId: r.customer.id, title: 'Phoned in', source: 'phone' })
      .expect(201);
    expect(typed.body.acknowledgement).toBeNull();
  });

  it('[NOT-001] tells the people who handle requests, unless they turned it off', async () => {
    const s = await setup();
    await s.submit();
    const r = await s.latest();
    const alerts = await sql.query<{ payload: Record<string, unknown> }>(
      `select payload from outbox_events where aggregate_id = $1 and event_type = 'request.received_email_requested'`,
      [r.id],
    );
    expect(alerts.rows).toHaveLength(1);
    expect(alerts.rows[0]!.payload).toMatchObject({
      to: s.owner.email,
      requestNumber: r.number,
      title: 'Radiator cold at the top',
      customerName: 'Robin Receipt',
      customerEmail: 'robin@example.test',
    });
    expect(alerts.rows[0]!.payload.requestUrl).toMatch(new RegExp(`/app/requests/${r.id}$`));

    await s.owner.agent
      .put('/api/v1/me/notification-preferences')
      .set(s.h)
      .send({ preferences: [{ category: 'new_requests', email: false }] })
      .expect(200);
    await s.submit({ description: 'Second radiator too' });
    const second = await s.latest();
    const log = await s.owner.agent
      .get('/api/v1/notifications?template=new_request')
      .set(s.h)
      .expect(200);
    const latest = log.body.data.find((m: { entity: { id: string } }) => m.entity.id === second.id);
    expect(latest).toMatchObject({ status: 'suppressed', suppressReason: 'opted_out' });
    // The email was off, but the alert in the app still shows both requests.
    const inApp = await s.owner.agent.get('/api/v1/me/alerts').set(s.h).expect(200);
    expect(inApp.body.data.map((a: { path: string }) => a.path)).toEqual([
      `/app/requests/${second.id}`,
      `/app/requests/${r.id}`,
    ]);
    expect(inApp.body.data[0].headline).toBe(`New request ${second.number} from Robin Receipt.`);
  });

  it('respects the customer opt-out and the organization switch, recording why nothing went', async () => {
    const s = await setup();
    await s.submit();
    const first = await s.latest();
    const customer = await s.owner.agent
      .get(`/api/v1/customers/${first.customer.id}`)
      .set(s.h)
      .expect(200);
    await s.owner.agent
      .patch(`/api/v1/customers/${first.customer.id}`)
      .set(s.h)
      .send({ serviceEmails: false, version: customer.body.version })
      .expect(200);

    // Same email: the existing customer is reused, and their opt-out holds.
    await s.submit({ description: 'Second radiator too' });
    const second = await s.latest();
    expect(second.customer.id).toBe(first.customer.id);
    expect(second.acknowledgement).toMatchObject({
      status: 'suppressed',
      suppressReason: 'opted_out',
    });
    expect((await outboxFor(second.id)).rows).toHaveLength(0);

    await s.owner.agent
      .put('/api/v1/settings/notifications')
      .set(s.h)
      .send({ customerRequestEmails: false })
      .expect(200, {
        customerVisitEmails: false,
        customerRequestEmails: false,
        customerPortal: false,
        reviewUrl: null,
        reviewRequestDelayDays: null,
      });
    await s.submit({ email: 'someone.new@example.test', description: 'Boiler service' });
    const third = await s.latest();
    expect(third.acknowledgement).toMatchObject({
      status: 'suppressed',
      suppressReason: 'disabled_by_organization',
    });
    expect((await outboxFor(third.id)).rows).toHaveLength(0);

    await s.owner.agent.put('/api/v1/settings/notifications').set(s.h).send({}).expect(422);
  });

  it("[CUS-004] an unticked consent box is the visitor's own opt-out; a ticked one never undoes one", async () => {
    const s = await setup();
    await s.submit({ serviceEmails: false });
    const first = await s.latest();
    expect(first.acknowledgement).toMatchObject({
      status: 'suppressed',
      suppressReason: 'opted_out',
    });
    const customer = await s.owner.agent
      .get(`/api/v1/customers/${first.customer.id}`)
      .set(s.h)
      .expect(200);
    expect(customer.body).toMatchObject({
      serviceEmails: false,
      serviceEmailsChange: { source: 'request_form', by: null },
    });

    // Same visitor again with the box ticked (the default): their earlier choice stands.
    await s.submit({ description: 'Another radiator' });
    const second = await s.latest();
    expect(second.customer.id).toBe(first.customer.id);
    expect(second.acknowledgement).toMatchObject({ status: 'suppressed' });

    // An existing customer who gets emails can opt out from the form too.
    const s2 = await setup();
    await s2.submit();
    await s2.submit({ serviceEmails: false, description: 'Boiler' });
    const later = await s2.latest();
    const matched = await s2.owner.agent
      .get(`/api/v1/customers/${later.customer.id}`)
      .set(s2.h)
      .expect(200);
    expect(matched.body.serviceEmailsChange).toMatchObject({ source: 'request_form' });
    expect(later.acknowledgement).toMatchObject({ suppressReason: 'opted_out' });
  });
});
