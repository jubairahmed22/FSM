import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

const MONDAY = '2027-03-01';

describe('[SCH-006][VIS-014] map positions on the schedule and projects', () => {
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

  it('records, checks and clears a location’s position', async () => {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Mo', lastName: 'Map' })
        .expect(201)
    ).body;
    const add = (body: object) =>
      owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '1 Pin St', city: 'Leeds', countryCode: 'GB', ...body });
    const half = await add({ latitude: 53.8 }).expect(422);
    expect(half.body.errors[0].path).toBe('body.longitude');
    await add({ latitude: 91, longitude: 0 }).expect(422);
    const placed = (await add({ latitude: 53.800755, longitude: -1.549077 }).expect(201)).body;
    expect(placed).toMatchObject({ latitude: 53.800755, longitude: -1.549077 });

    const cleared = await owner.agent
      .patch(`/api/v1/locations/${placed.id}`)
      .set(h)
      .send({ latitude: null, longitude: null, version: placed.version })
      .expect(200);
    expect(cleared.body).toMatchObject({ latitude: null, longitude: null });
    const moved = await owner.agent
      .patch(`/api/v1/locations/${placed.id}`)
      .set(h)
      .send({ latitude: 51.5072, longitude: -0.1276, version: cleared.body.version })
      .expect(200);
    expect(moved.body).toMatchObject({ latitude: 51.5072, longitude: -0.1276 });
    const { rows } = await sql.query(
      `select action, metadata from audit_events where entity_id = $1 order by occurred_at`,
      [placed.id],
    );
    expect(rows.map((r) => r.action)).toEqual([
      'location.created',
      'location.updated',
      'location.updated',
    ]);
    expect(rows[1].metadata.changed).toEqual(['latitude', 'longitude']);
  });

  it('gives visits and projects their location’s position, to members who may see them', async () => {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Pia', lastName: 'Pins' })
        .expect(201)
    ).body;
    const location = (body: object) =>
      owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ city: 'Leeds', countryCode: 'GB', ...body })
        .expect(201)
        .then((r) => r.body);
    const placed = await location({ line1: '2 Pin St', latitude: 53.8, longitude: -1.55 });
    const unplaced = await location({ line1: '3 Lost Ln' });
    const tech = await owner.addMember('technician', 'Tom Tech');
    const book = async (serviceLocationId: string, title: string, hour: number) => {
      const job = (
        await owner.agent
          .post('/api/v1/jobs')
          .set(h)
          .send({ customerId: customer.id, serviceLocationId, title })
          .expect(201)
      ).body;
      const start = new Date(`${MONDAY}T${String(hour).padStart(2, '0')}:00:00Z`);
      await owner.agent
        .post(`/api/v1/jobs/${job.id}/visits`)
        .set(h)
        .send({
          startAt: start.toISOString(),
          endAt: new Date(start.getTime() + 3_600_000).toISOString(),
          assigneeIds: [tech.userId],
        })
        .expect(201);
      return job;
    };
    const first = await book(placed.id, 'Boiler', 9);
    const second = await book(unplaced.id, 'Radiator', 11);

    const range = new URLSearchParams({
      from: `${MONDAY}T00:00:00Z`,
      to: `${MONDAY}T23:59:59Z`,
    });
    const schedule = await owner.agent.get(`/api/v1/schedule?${range}`).set(h).expect(200);
    const byJob = new Map(
      schedule.body.visits.map((v: { job: { id: string } }) => [v.job.id, v] as const),
    );
    expect(byJob.get(first.id)).toMatchObject({
      coordinates: { latitude: 53.8, longitude: -1.55 },
      assignments: [{ userId: tech.userId, name: 'Tom Tech' }],
    });
    expect(byJob.get(second.id)).toMatchObject({ coordinates: null });
    // The map reads the schedule, so it is only for those who may read the whole schedule.
    await tech.agent.get(`/api/v1/schedule?${range}`).set(h).expect(403);

    const project = await owner.agent.get(`/api/v1/projects?jobId=${first.id}`).set(h).expect(200);
    expect(project.body.data[0].serviceLocation).toMatchObject({
      id: placed.id,
      coordinates: { latitude: 53.8, longitude: -1.55 },
    });
    const other = await owner.agent.get(`/api/v1/projects?jobId=${second.id}`).set(h).expect(200);
    expect(other.body.data[0].serviceLocation).toMatchObject({ coordinates: null });
    // An assigned technician sees the position of their own projects only.
    const mine = await tech.agent.get('/api/v1/projects').set(h).expect(200);
    expect(mine.body.data.map((p: { job: { id: string } | null }) => p.job?.id).sort()).toEqual(
      [first.id, second.id].sort(),
    );
  });
});
