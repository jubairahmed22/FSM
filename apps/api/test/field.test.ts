import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();

describe('[TEC-001][TEC-002][TEC-003][TEC-004][TEC-006] technician field work', () => {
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

  /** A job with a priced line, a visit booked around now, and Tara assigned. */
  async function setup() {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const tara = await owner.addMember('technician', 'Tara Tech');
    const ben = await owner.addMember('technician', 'Ben Tech');
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({
          customerType: 'individual',
          firstName: 'Fran',
          lastName: 'Field',
          phone: '01234 567890',
        })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({
          line1: '12 Site Rd',
          city: 'Hull',
          countryCode: 'GB',
          accessInstructions: 'Gate code 4321',
        })
        .expect(201)
    ).body;
    const job = (
      await owner.agent
        .post('/api/v1/jobs')
        .set(h)
        .send({
          customerId: customer.id,
          serviceLocationId: location.id,
          title: 'Fix leak',
          instructions: 'Dog in garden',
          lines: [
            {
              itemType: 'service',
              name: 'Leak repair',
              quantity: '1.5',
              unitPrice: '90',
              unitCost: '30',
              taxTreatment: 'taxable',
            },
          ],
        })
        .expect(201)
    ).body;
    const booked = await owner.agent
      .post(`/api/v1/jobs/${job.id}/visits`)
      .set(h)
      .send({
        startAt: minutesAgo(30),
        endAt: new Date(Date.now() + 90 * 60_000).toISOString(),
        assigneeIds: [tara.userId],
        override: { reason: 'Test window' },
      })
      .expect(201);
    const visit = booked.body.visits[0];
    const range = `from=${minutesAgo(24 * 60)}&to=${new Date(Date.now() + 86_400_000).toISOString()}`;
    return { owner, h, tara, ben, job, visit, range };
  }

  const act = (
    s: Awaited<ReturnType<typeof setup>>,
    agent = s.tara.agent,
    action: string,
    extra: Partial<{ operationId: string; occurredAt: string; visitId: string }> = {},
  ) =>
    agent
      .post(`/api/v1/field/visits/${extra.visitId ?? s.visit.id}/actions`)
      .set(s.h)
      .send({
        operationId: extra.operationId ?? randomUUID(),
        occurredAt: extra.occurredAt ?? new Date().toISOString(),
        action,
      });

  it('[TEC-001][TEC-002] shows technicians only their visits, with what they need and no prices', async () => {
    const s = await setup();
    const list = await s.tara.agent.get(`/api/v1/field/visits?${s.range}`).set(s.h).expect(200);
    expect(list.body.data).toMatchObject([
      {
        id: s.visit.id,
        status: 'scheduled',
        job: { number: s.job.number, title: 'Fix leak' },
        customer: { name: 'Fran Field' },
        team: [{ name: 'Tara Tech' }],
        actions: ['en_route', 'arrive'],
      },
    ]);
    const other = await s.ben.agent.get(`/api/v1/field/visits?${s.range}`).set(s.h).expect(200);
    expect(other.body.data).toEqual([]);
    await s.ben.agent.get(`/api/v1/field/visits/${s.visit.id}`).set(s.h).expect(404);

    const detail = await s.tara.agent
      .get(`/api/v1/field/visits/${s.visit.id}`)
      .set(s.h)
      .expect(200);
    expect(detail.body).toMatchObject({
      job: { instructions: 'Dog in garden', instructionsShareable: false },
      customer: { name: 'Fran Field', phone: '01234 567890' },
      location: { line1: '12 Site Rd', accessInstructions: 'Gate code 4321' },
      lines: [{ name: 'Leak repair', quantity: '1.5' }],
      timeEntries: [],
    });
    expect(detail.body.projectId).toEqual(expect.any(String));
    expect(JSON.stringify(detail.body)).not.toMatch(/unitPrice|unitCost|"90"|total/);

    // The office can look, but only assigned people act.
    const office = await s.owner.agent
      .get(`/api/v1/field/visits/${s.visit.id}`)
      .set(s.h)
      .expect(200);
    expect(office.body.actions).toEqual([]);
    const notMine = await act(s, s.owner.agent, 'en_route').expect(403);
    expect(notMine.body.code).toBe('not_assigned');
    await act(s, s.ben.agent, 'en_route').expect(404);
  });

  it('[TEC-003][TEC-004][TEC-006] runs travel, arrival, work and completion once, with device times', async () => {
    const s = await setup();
    const leftAt = minutesAgo(40);
    const op = randomUUID();
    const first = await act(s, s.tara.agent, 'en_route', {
      operationId: op,
      occurredAt: leftAt,
    }).expect(200);
    expect(first.body).toMatchObject({ replayed: false, visit: { status: 'en_route' } });
    // The queue replays the same operation twice at once and once later: nothing doubles.
    const replays = await Promise.all([
      act(s, s.tara.agent, 'en_route', { operationId: op, occurredAt: leftAt }),
      act(s, s.tara.agent, 'en_route', { operationId: op, occurredAt: leftAt }),
    ]);
    expect(replays.map((r) => [r.status, r.body.replayed])).toEqual([
      [200, true],
      [200, true],
    ]);

    const arrivedAt = minutesAgo(20);
    const arrived = await act(s, s.tara.agent, 'arrive', { occurredAt: arrivedAt }).expect(200);
    expect(arrived.body.visit.timeEntries).toMatchObject([
      { kind: 'travel', startedAt: leftAt, endedAt: arrivedAt, user: { name: 'Tara Tech' } },
      { kind: 'on_site', startedAt: arrivedAt, endedAt: null },
    ]);
    const job = await s.owner.agent.get(`/api/v1/jobs/${s.job.id}`).set(s.h).expect(200);
    expect(job.body.status).toBe('in_progress');
    expect(job.body.visits[0].timeEntries).toHaveLength(2);

    // Completing straight from on site closes the clock at the device's time.
    const doneAt = minutesAgo(5);
    const done = await act(s, s.tara.agent, 'complete', { occurredAt: doneAt }).expect(200);
    expect(done.body.visit).toMatchObject({ status: 'completed', actions: [] });
    expect(done.body.visit.timeEntries[1]).toMatchObject({ kind: 'on_site', endedAt: doneAt });
    const ops = await sql.query(
      'select count(*)::int as n from field_operations where visit_id = $1',
      [s.visit.id],
    );
    expect(ops.rows[0].n).toBe(3);
  });

  it('[JOB-003][TEC-004][PRD 17.2] two visits and three technicians keep separate assignment and work histories', async () => {
    const s = await setup();
    const cara = await s.owner.addMember('technician', 'Cara Tech');
    await s.owner.agent
      .post(`/api/v1/visits/${s.visit.id}/assignments`)
      .set(s.h)
      .send({ userId: s.ben.userId, override: { reason: 'Two-person lift' } })
      .expect(200);
    const second = await s.owner.agent
      .post(`/api/v1/jobs/${s.job.id}/visits`)
      .set(s.h)
      .send({
        startAt: minutesAgo(30),
        endAt: new Date(Date.now() + 90 * 60_000).toISOString(),
        assigneeIds: [s.ben.userId, cara.userId],
        override: { reason: 'Same-day second crew' },
      })
      .expect(201);
    const visit2 = second.body.visits.find((v: { id: string }) => v.id !== s.visit.id).id;

    // Each technician works only their own visits, each with their own clock.
    await act(s, s.tara.agent, 'en_route', { occurredAt: minutesAgo(25) }).expect(200);
    await act(s, s.tara.agent, 'arrive', { occurredAt: minutesAgo(20) }).expect(200);
    await act(s, s.ben.agent, 'arrive', { occurredAt: minutesAgo(15), visitId: visit2 }).expect(
      200,
    );
    await act(s, cara.agent, 'arrive', { occurredAt: minutesAgo(10), visitId: s.visit.id }).expect(
      404,
    );

    const { rows: entries } = await sql.query(
      `select v.id = $2 as first, u.name, t.kind from time_entries t
       join job_visits v on v.id = t.visit_id join users u on u.id = t.user_id
       where v.job_id = $1 order by t.started_at`,
      [s.job.id, s.visit.id],
    );
    expect(entries).toEqual([
      { first: true, name: 'Tara Tech', kind: 'travel' },
      { first: true, name: 'Tara Tech', kind: 'on_site' },
      { first: false, name: 'Ben Tech', kind: 'on_site' },
    ]);
    const { rows: crews } = await sql.query(
      `select v.id = $2 as first, array_agg(u.name || ': ' || a.status order by u.name) as crew
       from visit_assignments a join job_visits v on v.id = a.visit_id join users u on u.id = a.user_id
       where v.job_id = $1 and a.status <> 'removed' group by v.id order by 1 desc`,
      [s.job.id, s.visit.id],
    );
    expect(crews).toEqual([
      { first: true, crew: ['Ben Tech: assigned', 'Tara Tech: started'] },
      { first: false, crew: ['Ben Tech: started', 'Cara Tech: assigned'] },
    ]);
    const job = (await s.owner.agent.get(`/api/v1/jobs/${s.job.id}`).set(s.h).expect(200)).body;
    expect(
      job.visits.map((v: { id: string; status: string }) => [v.id === s.visit.id, v.status]),
    ).toEqual(
      expect.arrayContaining([
        [true, 'on_site'],
        [false, 'on_site'],
      ]),
    );
  });

  it('[TEC-003] refuses bad device times and reused operation ids', async () => {
    const s = await setup();
    const future = await act(s, s.tara.agent, 'en_route', {
      occurredAt: new Date(Date.now() + 60 * 60_000).toISOString(),
    }).expect(422);
    expect(future.body.errors[0]).toMatchObject({ path: 'body.occurredAt', code: 'in_future' });
    const stale = await act(s, s.tara.agent, 'en_route', {
      occurredAt: new Date(Date.now() - 8 * 86_400_000).toISOString(),
    }).expect(422);
    expect(stale.body.errors[0].code).toBe('too_old');

    const op = randomUUID();
    await act(s, s.tara.agent, 'arrive', { operationId: op }).expect(200);
    const reused = await s.tara.agent
      .post(`/api/v1/field/visits/${s.visit.id}/notes`)
      .set(s.h)
      .send({ operationId: op, occurredAt: new Date().toISOString(), body: 'Hi' })
      .expect(409);
    expect(reused.body.code).toBe('operation_conflict');
    const outOfOrder = await act(s, s.tara.agent, 'en_route').expect(409);
    expect(outOfOrder.body.code).toBe('invalid_transition');
  });

  it('[TEC-003] notes land in the job’s project once, however often they are sent', async () => {
    const s = await setup();
    const op = randomUUID();
    const send = () =>
      s.tara.agent
        .post(`/api/v1/field/visits/${s.visit.id}/notes`)
        .set(s.h)
        .send({ operationId: op, occurredAt: minutesAgo(5), body: 'Valve seized, replaced it' });
    const first = await send().expect(200);
    expect(first.body).toMatchObject({
      replayed: false,
      comment: { body: 'Valve seized, replaced it', author: { name: 'Tara Tech' } },
    });
    expect((await send().expect(200)).body).toEqual({ comment: null, replayed: true });
    const detail = await s.tara.agent.get(`/api/v1/field/visits/${s.visit.id}`).set(s.h);
    const thread = await s.owner.agent
      .get(`/api/v1/projects/${detail.body.projectId}/comments`)
      .set(s.h)
      .expect(200);
    expect(thread.body.data.map((c: { body: string }) => c.body)).toEqual([
      'Valve seized, replaced it',
    ]);
  });

  it('[TEC-004] office corrections of time entries need job.update and are audited', async () => {
    const s = await setup();
    await act(s, s.tara.agent, 'arrive', { occurredAt: minutesAgo(30) }).expect(200);
    await act(s, s.tara.agent, 'start_work').expect(200);
    const done = await act(s, s.tara.agent, 'complete', { occurredAt: minutesAgo(1) }).expect(200);
    expect(done.body.visit).toMatchObject({ status: 'completed', actions: [] });
    const entry = done.body.visit.timeEntries[0];
    expect(entry).toMatchObject({ kind: 'on_site', edited: false, version: 1 });
    expect(entry.endedAt).not.toBeNull();

    const fixed = {
      startedAt: minutesAgo(45),
      endedAt: minutesAgo(2),
      reason: 'Forgot to tap arrived',
      version: 1,
    };
    await s.tara.agent.patch(`/api/v1/time-entries/${entry.id}`).set(s.h).send(fixed).expect(403);
    const edited = await s.owner.agent
      .patch(`/api/v1/time-entries/${entry.id}`)
      .set(s.h)
      .send(fixed)
      .expect(200);
    expect(edited.body).toMatchObject({ edited: true, version: 2, startedAt: fixed.startedAt });
    const bad = await s.owner.agent
      .patch(`/api/v1/time-entries/${entry.id}`)
      .set(s.h)
      .send({ ...fixed, version: 2, endedAt: null })
      .expect(422);
    expect(bad.body.errors[0].code).toBe('cannot_reopen');
    const audit = await s.owner.agent
      .get('/api/v1/audit-events?action=time_entry.edited')
      .set(s.h)
      .expect(200);
    expect(audit.body.data[0].metadata).toMatchObject({
      reason: 'Forgot to tap arrived',
      from: { startedAt: entry.startedAt },
      to: { startedAt: fixed.startedAt },
    });
    const visitAudit = await s.owner.agent
      .get('/api/v1/audit-events?action=visit')
      .set(s.h)
      .expect(200);
    expect(visitAudit.body.data.map((e: { action: string }) => e.action)).toEqual(
      expect.arrayContaining(['visit.arrived', 'visit.work_started', 'visit.completed']),
    );
  });
});
