import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[PRD 5.2] customer.read_assigned: technicians see only customers of their jobs', () => {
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

  it('opens assigned customers and their locations, and hides every other customer', async () => {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const tech = await owner.addMember('technician', 'Tom Tech');
    const customer = async (firstName: string) => {
      const c = (
        await owner.agent
          .post('/api/v1/customers')
          .set(h)
          .send({ customerType: 'individual', firstName, lastName: 'Client' })
          .expect(201)
      ).body;
      const l = (
        await owner.agent
          .post(`/api/v1/customers/${c.id}/locations`)
          .set(h)
          .send({ line1: `1 ${firstName} St`, city: 'York', countryCode: 'GB' })
          .expect(201)
      ).body;
      return { c, l };
    };
    const mine = await customer('Assigned');
    const other = await customer('Other');
    const job = (
      await owner.agent
        .post('/api/v1/jobs')
        .set(h)
        .send({ customerId: mine.c.id, serviceLocationId: mine.l.id, title: 'Fix tap' })
        .expect(201)
    ).body;

    // Not yet assigned: nothing is visible.
    await tech.agent.get(`/api/v1/customers/${mine.c.id}`).set(h).expect(404);

    await owner.agent
      .post(`/api/v1/jobs/${job.id}/visits`)
      .set(h)
      .send({
        startAt: '2030-05-03T09:00:00.000Z',
        endAt: '2030-05-03T11:00:00.000Z',
        assigneeIds: [tech.userId],
      })
      .expect(201);

    const seen = await tech.agent.get(`/api/v1/customers/${mine.c.id}`).set(h).expect(200);
    expect(seen.body.displayName).toBe('Assigned Client');
    await tech.agent.get(`/api/v1/locations/${mine.l.id}`).set(h).expect(200);
    await tech.agent
      .post(`/api/v1/customers/${mine.c.id}/notes`)
      .set(h)
      .send({ body: 'Gate code 1234' })
      .expect(201);

    await tech.agent.get(`/api/v1/customers/${other.c.id}`).set(h).expect(404);
    await tech.agent.get(`/api/v1/locations/${other.l.id}`).set(h).expect(404);
    await tech.agent
      .post(`/api/v1/customers/${other.c.id}/notes`)
      .set(h)
      .send({ body: 'Should not land' })
      .expect(404);
    // The list and timeline stay office-only.
    await tech.agent.get('/api/v1/customers').set(h).expect(403);
    await tech.agent.get(`/api/v1/customers/${mine.c.id}/timeline`).set(h).expect(403);
  });
});
