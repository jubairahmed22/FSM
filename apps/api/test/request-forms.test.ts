import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { splitName } from '../src/modules/request-forms/request-forms.service.js';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[REQ-004] public request form', () => {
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

  const anonymous = () => request(app.getHttpServer());
  const submission = (extra: object = {}) => ({
    name: 'Pat Public',
    email: 'Pat@Example.test',
    phone: '+44 7700 900123',
    addressLine1: '5 Mill Lane',
    city: 'York',
    description: 'Boiler making a banging noise\nStarted yesterday evening.',
    preferredWindow: 'morning',
    ...extra,
  });

  async function setup() {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const form = await owner.agent
      .post('/api/v1/request-forms')
      .set(h)
      .send({ introText: 'We reply within one working day.' })
      .expect(201);
    return { owner, h, form: form.body };
  }

  it('splits names sensibly', () => {
    expect(splitName('Ana María López')).toEqual({ firstName: 'Ana María', lastName: 'López' });
    expect(splitName('Cher')).toEqual({ firstName: 'Cher', lastName: null });
  });

  it('creates a numbered request, customer and location in the form’s organization only', async () => {
    const s = await setup();
    const other = await setup();
    const info = await anonymous().get(`/api/v1/public/request-forms/${s.form.token}`).expect(200);
    expect(info.body).toEqual({
      organizationName: 'Acme Heating',
      introText: 'We reply within one working day.',
      logoUrl: null,
    });

    await anonymous()
      .post(`/api/v1/public/request-forms/${s.form.token}/requests`)
      .send(submission())
      .expect(202, { received: true });

    const list = await s.owner.agent.get('/api/v1/requests').set(s.h).expect(200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({
      number: 'REQ-0001',
      title: 'Boiler making a banging noise',
      source: 'public_form',
      status: 'new',
      customer: { name: 'Pat Public' },
    });
    const detail = await s.owner.agent
      .get(`/api/v1/requests/${list.body.data[0].id}`)
      .set(s.h)
      .expect(200);
    expect(detail.body.serviceLocation.label).toBe('5 Mill Lane, York');
    expect(detail.body.createdBy).toBeNull();
    const otherList = await other.owner.agent.get('/api/v1/requests').set(other.h).expect(200);
    expect(otherList.body.data).toHaveLength(0);

    // A second request from the same person reuses the customer and location.
    await anonymous()
      .post(`/api/v1/public/request-forms/${s.form.token}/requests`)
      .send(
        submission({
          email: 'pat@example.test',
          addressLine1: '5 MILL LANE',
          description: 'Also a tap',
        }),
      )
      .expect(202);
    const customers = await s.owner.agent.get('/api/v1/customers?q=Pat').set(s.h).expect(200);
    expect(customers.body.data).toHaveLength(1);
    expect(customers.body.data[0].tags).toEqual(['web-lead']);
    const customer = await s.owner.agent
      .get(`/api/v1/customers/${customers.body.data[0].id}`)
      .set(s.h)
      .expect(200);
    expect(customer.body.locations).toHaveLength(1);
  });

  it('validates input and silently drops honeypot submissions', async () => {
    const s = await setup();
    const bad = await anonymous()
      .post(`/api/v1/public/request-forms/${s.form.token}/requests`)
      .send(submission({ email: 'nope', description: '' }))
      .expect(422);
    expect(bad.body.errors.map((e: { path: string }) => e.path).sort()).toEqual([
      'body.description',
      'body.email',
    ]);
    await anonymous()
      .post(`/api/v1/public/request-forms/${s.form.token}/requests`)
      .send(submission({ website: 'http://spam.example' }))
      .expect(202);
    const list = await s.owner.agent.get('/api/v1/requests').set(s.h).expect(200);
    expect(list.body.data).toHaveLength(0);
  });

  it('rate-limits each connection per form', async () => {
    const s = await setup();
    const url = `/api/v1/public/request-forms/${s.form.token}/requests`;
    for (let i = 0; i < 5; i++) {
      await anonymous()
        .post(url)
        .send(submission({ description: `Job ${i}` }))
        .expect(202);
    }
    const limited = await anonymous().post(url).send(submission()).expect(429);
    expect(limited.body.code).toBe('rate_limited');
  });

  it('disabled forms and rotated tokens stop accepting requests', async () => {
    const s = await setup();
    await anonymous().get('/api/v1/public/request-forms/not-a-real-token-at-all').expect(404);

    const rotated = await s.owner.agent
      .patch(`/api/v1/request-forms/${s.form.id}`)
      .set(s.h)
      .send({ rotateToken: true, version: s.form.version })
      .expect(200);
    expect(rotated.body.token).not.toBe(s.form.token);
    await anonymous()
      .post(`/api/v1/public/request-forms/${s.form.token}/requests`)
      .send(submission())
      .expect(404);

    await s.owner.agent
      .patch(`/api/v1/request-forms/${s.form.id}`)
      .set(s.h)
      .send({ enabled: false, version: rotated.body.version })
      .expect(200);
    await anonymous().get(`/api/v1/public/request-forms/${rotated.body.token}`).expect(404);

    const audit = await sql.query(
      `select action from audit_events where entity_id = $1 order by id`,
      [s.form.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual([
      'request_form.created',
      'request_form.token_rotated',
      'request_form.updated',
    ]);
  });

  it('only settings managers can manage forms', async () => {
    const s = await setup();
    const dispatcher = await s.owner.addMember('dispatcher');
    await dispatcher.agent.get('/api/v1/request-forms').set(s.h).expect(403);
  });
});
