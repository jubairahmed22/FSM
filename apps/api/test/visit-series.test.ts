import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

interface Visit {
  id: string;
  status: string;
  startAt: string | null;
  endAt: string | null;
  instructions: string;
  cancelReason: string | null;
  assignments: { userId: string }[];
  series: { id: string; occurrenceDate: string; detached: boolean } | null;
  version: number;
}

describe('[SCH-008] recurring visits', () => {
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
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Rex', lastName: 'Recurring' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '9 Repeat Rd', city: 'York', countryCode: 'GB' })
        .expect(201)
    ).body;
    const job = (
      await owner.agent
        .post('/api/v1/jobs')
        .set(h)
        .send({ customerId: customer.id, serviceLocationId: location.id, title: 'Pool care' })
        .expect(201)
    ).body;
    const create = (body: object) =>
      owner.agent.post(`/api/v1/jobs/${job.id}/visit-series`).set(h).send(body);
    return { owner, h, job, create };
  }

  // US daylight saving starts on 2030-03-10.
  const weekly = {
    frequency: 'weekly',
    startDate: '2030-03-04',
    startTime: '09:00',
    durationMinutes: 90,
    timezone: 'America/New_York',
    end: { type: 'count', count: 3 },
    instructions: 'Gate code 1234',
  };

  it('generates one visit per occurrence at the same local time across a DST change', async () => {
    const { owner, create } = await setup();
    const job = (await create({ ...weekly, assigneeIds: [owner.userId] }).expect(201)).body;
    expect(job.status).toBe('scheduled');
    expect(job.visitSeries).toHaveLength(1);
    const series = job.visitSeries[0];
    expect(series).toMatchObject({
      description: 'Every week · 3 visits',
      startTime: '09:00',
      upcoming: 3,
      endedAt: null,
    });
    const visits: Visit[] = job.visits;
    expect(visits.map((v) => [v.startAt, v.endAt, v.series?.occurrenceDate])).toEqual([
      ['2030-03-04T14:00:00.000Z', '2030-03-04T15:30:00.000Z', '2030-03-04'],
      ['2030-03-11T13:00:00.000Z', '2030-03-11T14:30:00.000Z', '2030-03-11'],
      ['2030-03-18T13:00:00.000Z', '2030-03-18T14:30:00.000Z', '2030-03-18'],
    ]);
    for (const v of visits) {
      expect(v.status).toBe('scheduled');
      expect(v.instructions).toBe('Gate code 1234');
      expect(v.assignments.map((a) => a.userId)).toEqual([owner.userId]);
      expect(v.series).toMatchObject({ id: series.id, detached: false });
    }
    // Idempotent generation: an occurrence can have only one visit.
    await expect(
      sql.query(
        `insert into job_visits (id, organization_id, job_id, timezone, series_id, occurrence_date)
         select gen_random_uuid(), organization_id, job_id, timezone, series_id, occurrence_date
         from job_visits where id = $1`,
        [visits[0]!.id],
      ),
    ).rejects.toThrow(/job_visits_series_occurrence_unique/);
    const { rows } = await sql.query(
      `select metadata from audit_events where action = 'visit_series.created' and entity_id = $1`,
      [job.id],
    );
    expect(rows[0].metadata).toMatchObject({ visits: 3, rule: 'Every week · 3 visits' });
  });

  it('applies series changes to upcoming visits but not to ones edited on their own', async () => {
    const { owner, h, create } = await setup();
    let job = (await create(weekly).expect(201)).body;
    const [first, second] = job.visits as Visit[];
    // Move the second occurrence on its own: it detaches from the series.
    job = (
      await owner.agent
        .patch(`/api/v1/visits/${second!.id}`)
        .set(h)
        .send({
          startAt: '2030-03-12T15:00:00.000Z',
          endAt: '2030-03-12T16:00:00.000Z',
          version: second!.version,
        })
        .expect(200)
    ).body;
    expect(job.visits.find((v: Visit) => v.id === second!.id).series.detached).toBe(true);
    expect(job.visitSeries[0].upcoming).toBe(2);

    const series = job.visitSeries[0];
    job = (
      await owner.agent
        .patch(`/api/v1/visit-series/${series.id}`)
        .set(h)
        .send({
          startTime: '10:30',
          durationMinutes: 60,
          instructions: 'Ring first',
          version: series.version,
        })
        .expect(200)
    ).body;
    const byId = new Map((job.visits as Visit[]).map((v) => [v.id, v]));
    expect(byId.get(first!.id)).toMatchObject({
      startAt: '2030-03-04T15:30:00.000Z',
      endAt: '2030-03-04T16:30:00.000Z',
      instructions: 'Ring first',
    });
    expect(byId.get(second!.id)).toMatchObject({
      startAt: '2030-03-12T15:00:00.000Z',
      instructions: 'Gate code 1234',
    });
    expect(job.visitSeries[0]).toMatchObject({ startTime: '10:30', durationMinutes: 60 });
    // Stale version.
    await owner.agent
      .patch(`/api/v1/visit-series/${series.id}`)
      .set(h)
      .send({ startTime: '11:00', version: series.version })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('edit_conflict'));
  });

  it('ending a series cancels its upcoming visits and freezes it', async () => {
    const { owner, h, create } = await setup();
    let job = (
      await create({
        ...weekly,
        frequency: 'monthly',
        startDate: '2030-01-31',
        end: { type: 'until', until: '2030-06-30' },
      }).expect(201)
    ).body;
    // Months without a 31st are skipped.
    expect((job.visits as Visit[]).map((v) => v.series!.occurrenceDate)).toEqual([
      '2030-01-31',
      '2030-03-31',
      '2030-05-31',
    ]);
    const series = job.visitSeries[0];
    job = (
      await owner.agent
        .post(`/api/v1/visit-series/${series.id}/end`)
        .set(h)
        .send({ reason: 'Contract ended', version: series.version })
        .expect(200)
    ).body;
    expect(job.visitSeries[0].endedAt).not.toBeNull();
    expect(job.visitSeries[0].upcoming).toBe(0);
    for (const v of job.visits as Visit[]) {
      expect(v).toMatchObject({ status: 'cancelled', cancelReason: 'Contract ended' });
    }
    // With nothing booked any more, the job drops back from scheduled.
    expect(job.status).toBe('ready');
    await owner.agent
      .patch(`/api/v1/visit-series/${series.id}`)
      .set(h)
      .send({ startTime: '11:00', version: job.visitSeries[0].version })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('series_ended'));
  });

  it('rejects rules that cannot be booked', async () => {
    const { owner, h, create } = await setup();
    const problem = async (body: object) =>
      (await create({ ...weekly, ...body }).expect(422)).body.errors[0];
    expect(await problem({ startDate: '2020-01-06' })).toMatchObject({
      path: 'body.startDate',
      code: 'start_in_past',
    });
    expect(
      await problem({ frequency: 'daily', end: { type: 'until', until: '2031-12-31' } }),
    ).toMatchObject({ code: 'too_many_occurrences' });
    expect(
      await problem({ weekdays: [7], end: { type: 'until', until: '2030-03-06' } }),
    ).toMatchObject({ code: 'no_occurrences' });
    await owner.agent
      .patch(`/api/v1/visit-series/00000000-0000-4000-8000-000000000000`)
      .set(h)
      .send({ startTime: '10:00', version: 1 })
      .expect(404);
  });
});
