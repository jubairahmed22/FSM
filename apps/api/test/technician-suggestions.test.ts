import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[SCH-007] advisory technician suggestions', () => {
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

  it('ranks people by availability, skills, workload and distance, with reasons, and assigns nobody', async () => {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const member = async (name: string, skills: string[]) => {
      const m = await owner.addMember('technician', name);
      if (skills.length > 0) {
        await owner.agent
          .patch(`/api/v1/members/${m.membershipId}/profile`)
          .set(h)
          .send({ version: 1, skills })
          .expect(200);
      }
      return m;
    };
    const gina = await member('Gina Gas', ['Gas Safe']);
    const ben = await member('Ben Busy', ['Gas safe']);
    await member('Una Unskilled', []);

    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Sue', lastName: 'Suggest' })
        .expect(201)
    ).body;
    const location = async (line1: string, latitude: number) =>
      (
        await owner.agent
          .post(`/api/v1/customers/${customer.id}/locations`)
          .set(h)
          .send({ line1, city: 'London', countryCode: 'GB', latitude, longitude: -0.12 })
          .expect(201)
      ).body;
    const near = await location('1 North Rd', 51.5);
    const far = await location('2 Far Rd', 51.6);
    const job = async (serviceLocationId: string, requiredSkills: string[] = []) =>
      (
        await owner.agent
          .post('/api/v1/jobs')
          .set(h)
          .send({ customerId: customer.id, serviceLocationId, title: 'Boiler', requiredSkills })
          .expect(201)
      ).body;
    const visit = async (jobId: string, startAt: string, endAt: string, assigneeIds: string[]) =>
      (
        await owner.agent
          .post(`/api/v1/jobs/${jobId}/visits`)
          .set(h)
          .send({ startAt, endAt, assigneeIds })
          .expect(201)
      ).body.visits[0];

    // Gina's morning visit is at the first address; Ben is busy at the target time.
    const morning = await job(near.id);
    await visit(morning.id, '2030-03-05T09:00:00Z', '2030-03-05T10:00:00Z', [gina.userId]);
    const other = await job(near.id);
    await visit(other.id, '2030-03-05T13:30:00Z', '2030-03-05T14:30:00Z', [ben.userId]);

    const target = await job(far.id, ['gas safe', 'Gas Safe']);
    expect(target.requiredSkills).toEqual(['gas safe']);
    const v = await visit(target.id, '2030-03-05T13:00:00Z', '2030-03-05T14:00:00Z', []);

    const res = await owner.agent.get(`/api/v1/visits/${v.id}/suggestions`).set(h).expect(200);
    expect(res.body.requiredSkills).toEqual(['gas safe']);
    const names = res.body.suggestions.map((s: { name: string }) => s.name);
    expect(names).toEqual(['Gina Gas', 'Olive Owner', 'Una Unskilled', 'Ben Busy']);
    const [first] = res.body.suggestions;
    expect(first).toMatchObject({
      userId: gina.userId,
      available: true,
      matchedSkills: ['gas safe'],
      missingSkills: [],
      bookedMinutes: 60,
      distanceKm: 11.1,
    });
    expect(first.reasons).toEqual([
      'Free at this time',
      'Has all required skills (gas safe)',
      '1 h booked that day',
      '11.1 km from their previous visit',
    ]);
    const benRow = res.body.suggestions.at(-1);
    expect(benRow.available).toBe(false);
    expect(benRow.conflicts[0]).toMatchObject({ kind: 'overlap', blocking: true });

    // Advisory: nothing was assigned.
    const after = await owner.agent.get(`/api/v1/jobs/${target.id}`).set(h).expect(200);
    expect(after.body.visits[0].assignments).toEqual([]);

    // Assigned people drop out of the list.
    await owner.agent
      .post(`/api/v1/visits/${v.id}/assignments`)
      .set(h)
      .send({ userId: gina.userId })
      .expect(200);
    const again = await owner.agent.get(`/api/v1/visits/${v.id}/suggestions`).set(h).expect(200);
    expect(again.body.suggestions.map((s: { name: string }) => s.name)).not.toContain('Gina Gas');

    // A visit with no booking has nothing to compare against.
    const unbooked = (
      await owner.agent.post(`/api/v1/jobs/${target.id}/visits`).set(h).send({}).expect(201)
    ).body.visits.find((x: { startAt: string | null }) => x.startAt === null);
    await owner.agent
      .get(`/api/v1/visits/${unbooked.id}/suggestions`)
      .set(h)
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('visit_not_scheduled'));
    // Technicians cannot assign, so they get no suggestions either.
    await gina.agent.get(`/api/v1/visits/${v.id}/suggestions`).set(h).expect(403);
  });
});
