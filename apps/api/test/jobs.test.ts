import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[JOB-001][JOB-002][JOB-003][QUO-005][REQ-003] jobs, visits and assignments', () => {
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

  async function setup() {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Jo', lastName: 'Jobber' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '9 Work Rd', city: 'Leeds', countryCode: 'GB' })
        .expect(201)
    ).body;
    const createJob = (body: object = {}) =>
      owner.agent
        .post('/api/v1/jobs')
        .set(h)
        .send({
          customerId: customer.id,
          serviceLocationId: location.id,
          title: 'Replace boiler',
          lines: [
            {
              itemType: 'service',
              name: 'Fitting',
              quantity: '2',
              unitPrice: '80',
              taxTreatment: 'taxable',
            },
          ],
          ...body,
        });
    return { owner, h, customer, location, createJob };
  }

  const at = (start: string, hours: number) => ({
    startAt: start,
    endAt: new Date(new Date(start).getTime() + hours * 3_600_000).toISOString(),
  });

  it('creates a job directly, edits it with version checks and keeps instructions internal', async () => {
    const s = await setup();
    const res = await s.createJob({
      priority: 'high',
      expectedDurationMinutes: 240,
      instructions: 'Key under the mat',
      taxRate: '20',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const job = res.body;
    expect(job).toMatchObject({
      number: 'J-0001',
      status: 'ready',
      priority: 'high',
      currency: 'GBP',
      instructions: 'Key under the mat',
      instructionsShareable: false,
      request: null,
      quote: null,
      nextVisit: null,
      visits: [],
      totals: { subtotal: '160.00', tax: '32.00', total: '192.00' },
      lines: [{ name: 'Fitting', lineTotal: '160.00' }],
      createdBy: { name: 'Olive Owner' },
      version: 1,
    });

    const draft = await s.createJob({ draft: true }).expect(201);
    expect(draft.body).toMatchObject({ number: 'J-0002', status: 'draft' });

    const edited = await s.owner.agent
      .patch(`/api/v1/jobs/${job.id}`)
      .set(s.h)
      .send({ version: 1, title: 'Replace combi boiler', lines: [] })
      .expect(200);
    expect(edited.body).toMatchObject({ title: 'Replace combi boiler', version: 2, lines: [] });
    expect(edited.body.totals.total).toBe('0.00');
    const stale = await s.owner.agent
      .patch(`/api/v1/jobs/${job.id}`)
      .set(s.h)
      .send({ version: 1, title: 'Lost update' })
      .expect(409);
    expect(stale.body.code).toBe('edit_conflict');

    const list = await s.owner.agent.get('/api/v1/jobs?q=combi').set(s.h).expect(200);
    expect(list.body.data.map((j: { number: string }) => j.number)).toEqual(['J-0001']);

    const invalidLocation = await s.createJob({ serviceLocationId: s.customer.id }).expect(422);
    expect(invalidLocation.body.errors[0].path).toBe('body.serviceLocationId');
    const missingTitle = await s.createJob({ title: ' ' }).expect(422);
    expect(missingTitle.body.errors[0].path).toBe('body.title');
  });

  it('holds, resumes and cancels jobs only through explicit actions', async () => {
    const s = await setup();
    const job = (await s.createJob().expect(201)).body;
    const act = (body: object) =>
      s.owner.agent.post(`/api/v1/jobs/${job.id}/status`).set(s.h).send(body);

    const noReason = await act({ action: 'hold', version: 1 }).expect(422);
    expect(noReason.body.errors[0].path).toBe('body.reason');
    const held = await act({ action: 'hold', reason: 'Parts on order', version: 1 }).expect(200);
    expect(held.body).toMatchObject({ status: 'on_hold', statusReason: 'Parts on order' });
    const bad = await act({ action: 'mark_ready', version: 2 }).expect(409);
    expect(bad.body.code).toBe('invalid_transition');

    // A visit booked while on hold makes the job scheduled when it resumes.
    await s.owner.agent
      .post(`/api/v1/jobs/${job.id}/visits`)
      .set(s.h)
      .send(at('2030-03-04T09:00:00Z', 2))
      .expect(201);
    const resumed = await act({ action: 'resume', version: 2 }).expect(200);
    expect(resumed.body).toMatchObject({ status: 'scheduled', statusReason: null });

    const cancelled = await act({ action: 'cancel', reason: 'Customer moved', version: 3 }).expect(
      200,
    );
    expect(cancelled.body.status).toBe('cancelled');
    expect(cancelled.body.visits[0]).toMatchObject({
      status: 'cancelled',
      cancelReason: 'Job cancelled: Customer moved',
    });
    const locked = await s.owner.agent
      .patch(`/api/v1/jobs/${job.id}`)
      .set(s.h)
      .send({ version: 4, title: 'Too late' })
      .expect(409);
    expect(locked.body.code).toBe('job_not_editable');
    await s.owner.agent.post(`/api/v1/jobs/${job.id}/visits`).set(s.h).send({}).expect(409);

    const { rows } = await sql.query<{ action: string; metadata: { to?: string } }>(
      `select action, metadata from audit_events where entity_id = $1 order by id`,
      [job.id],
    );
    expect(rows.map((r) => [r.action, r.metadata.to ?? null])).toEqual([
      ['job.created', null],
      ['job.status_changed', 'on_hold'],
      ['visit.created', null],
      ['job.status_changed', 'scheduled'],
      ['job.status_changed', 'cancelled'],
    ]);
  });

  it('[REQ-003] turns an open request into a job once', async () => {
    const s = await setup();
    const req = (
      await s.owner.agent
        .post('/api/v1/requests')
        .set(s.h)
        .send({ customerId: s.customer.id, title: 'Leaking pipe', source: 'phone' })
        .expect(201)
    ).body;
    const job = await s.createJob({ requestId: req.id }).expect(201);
    expect(job.body.request).toEqual({ id: req.id, number: req.number });
    const after = await s.owner.agent.get(`/api/v1/requests/${req.id}`).set(s.h).expect(200);
    expect(after.body.status).toBe('converted');
    const again = await s.createJob({ requestId: req.id }).expect(409);
    expect(again.body.code).toBe('request_not_open');

    const technician = await s.owner.addMember('technician');
    await technician.agent
      .post('/api/v1/jobs')
      .set(s.h)
      .send({ customerId: s.customer.id, serviceLocationId: s.location.id, title: 'x' })
      .expect(403);
  });

  it('[QUO-005] converts only an approved quote, exactly once, copying its lines and terms', async () => {
    const s = await setup();
    const req = (
      await s.owner.agent
        .post('/api/v1/requests')
        .set(s.h)
        .send({ customerId: s.customer.id, title: 'Bathroom', source: 'phone' })
        .expect(201)
    ).body;
    const quote = (
      await s.owner.agent
        .post('/api/v1/quotes')
        .set(s.h)
        .send({
          customerId: s.customer.id,
          serviceLocationId: s.location.id,
          requestId: req.id,
          title: 'Bathroom refit',
          terms: 'Half up front',
          taxRate: '10',
          lines: [
            {
              itemType: 'service',
              name: 'Tiling',
              quantity: '3',
              unitPrice: '50',
              taxTreatment: 'taxable',
            },
            {
              itemType: 'discount',
              name: 'Loyalty',
              quantity: '1',
              unitPrice: '10',
              taxTreatment: 'taxable',
            },
          ],
        })
        .expect(201)
    ).body;
    const convert = (version: number) =>
      s.owner.agent.post(`/api/v1/quotes/${quote.id}/convert-to-job`).set(s.h).send({ version });

    const draft = await convert(1).expect(409);
    expect(draft.body.code).toBe('quote_not_approved');
    const sent = await s.owner.agent
      .post(`/api/v1/quotes/${quote.id}/send`)
      .set(s.h)
      .send({ version: 1, email: null })
      .expect(200);
    const token = (sent.body.customerUrl as string).split('#')[1]!;
    await anonymous()
      .post('/api/v1/public/quotes/respond')
      .send({ token, revision: 1, action: 'approve', name: 'Jo Jobber' })
      .expect(200);
    const approved = await s.owner.agent.get(`/api/v1/quotes/${quote.id}`).set(s.h).expect(200);

    // Two people press "Convert" at once: exactly one job is created.
    const [a, b] = await Promise.all([
      convert(approved.body.version),
      convert(approved.body.version),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    const job = (a.status === 201 ? a : b).body;
    const refused = (a.status === 201 ? b : a).body;
    expect(refused.code).toBe('quote_already_converted');
    expect(job).toMatchObject({
      status: 'ready',
      title: 'Bathroom refit',
      terms: 'Half up front',
      taxRate: '10',
      quote: { id: quote.id, number: quote.number, revision: 1 },
      request: { id: req.id },
      totals: { subtotal: '150.00', discount: '10.00', tax: '14.00', total: '154.00' },
      lines: [
        { name: 'Tiling', lineTotal: '150.00' },
        { name: 'Loyalty', lineTotal: '-10.00' },
      ],
    });
    const later = await convert(approved.body.version + 1).expect(409);
    expect(later.body.code).toBe('quote_already_converted');
    expect(later.body.detail).toContain(job.number);

    const converted = await s.owner.agent.get(`/api/v1/quotes/${quote.id}`).set(s.h).expect(200);
    expect(converted.body.status).toBe('converted');
    const request2 = await s.owner.agent.get(`/api/v1/requests/${req.id}`).set(s.h).expect(200);
    expect(request2.body.status).toBe('converted');
    const { rows } = await sql.query(`select count(*)::int as n from jobs where quote_id = $1`, [
      quote.id,
    ]);
    expect(rows[0].n).toBe(1);
  });

  it('[JOB-003] books visits with several technicians and derives the job status', async () => {
    const s = await setup();
    const job = (await s.createJob().expect(201)).body;
    const tech1 = await s.owner.addMember('technician', 'Tara Tech');
    const tech2 = await s.owner.addMember('technician', 'Ben Tech');
    const dispatcher = await s.owner.addMember('dispatcher', 'Dee Dispatch');
    const assignees = await dispatcher.agent.get('/api/v1/assignees').set(s.h).expect(200);
    expect(assignees.body.data.map((a: { name: string }) => a.name)).toEqual([
      'Ben Tech',
      'Dee Dispatch',
      'Olive Owner',
      'Tara Tech',
    ]);
    await tech1.agent.get('/api/v1/assignees').set(s.h).expect(403);

    // Technicians see nothing until assigned.
    await tech1.agent.get(`/api/v1/jobs/${job.id}`).set(s.h).expect(404);
    expect((await tech1.agent.get('/api/v1/jobs').set(s.h).expect(200)).body.data).toEqual([]);

    const unscheduled = await dispatcher.agent
      .post(`/api/v1/jobs/${job.id}/visits`)
      .set(s.h)
      .send({ instructions: 'Survey first' })
      .expect(201);
    expect(unscheduled.body.status).toBe('ready');
    expect(unscheduled.body.visits[0]).toMatchObject({
      status: 'unscheduled',
      startAt: null,
      timezone: 'Europe/London',
    });

    const booked = await dispatcher.agent
      .post(`/api/v1/jobs/${job.id}/visits`)
      .set(s.h)
      .send({
        ...at('2030-03-26T08:00:00Z', 3),
        timezone: 'Europe/Paris',
        assigneeIds: [tech1.userId, tech2.userId],
      })
      .expect(201);
    expect(booked.body.status).toBe('scheduled');
    expect(booked.body.nextVisit).toEqual({
      startAt: '2030-03-26T08:00:00.000Z',
      endAt: '2030-03-26T11:00:00.000Z',
      timezone: 'Europe/Paris',
    });
    const visit = booked.body.visits[0];
    expect(visit.assignments.map((a: { name: string }) => a.name)).toEqual([
      'Ben Tech',
      'Tara Tech',
    ]);
    // One job header, two visits.
    expect(booked.body.visits).toHaveLength(2);

    const seen = await tech1.agent.get(`/api/v1/jobs/${job.id}`).set(s.h).expect(200);
    expect(seen.body.number).toBe(job.number);
    expect((await tech1.agent.get('/api/v1/jobs').set(s.h).expect(200)).body.data).toHaveLength(1);
    await tech1.agent.post(`/api/v1/jobs/${job.id}/visits`).set(s.h).send({}).expect(403);

    const dup = await dispatcher.agent
      .post(`/api/v1/visits/${visit.id}/assignments`)
      .set(s.h)
      .send({ userId: tech1.userId })
      .expect(409);
    expect(dup.body.code).toBe('already_assigned');
    const outsider = await ownerWithOrg();
    const foreign = await dispatcher.agent
      .post(`/api/v1/visits/${visit.id}/assignments`)
      .set(s.h)
      .send({ userId: outsider.userId })
      .expect(422);
    expect(foreign.body.errors[0].code).toBe('invalid_assignee');

    const removed = await dispatcher.agent
      .post(`/api/v1/visits/${visit.id}/assignments/${tech1.userId}/remove`)
      .set(s.h)
      .expect(200);
    expect(removed.body.visits[0].assignments.map((a: { name: string }) => a.name)).toEqual([
      'Ben Tech',
    ]);
    await tech1.agent.get(`/api/v1/jobs/${job.id}`).set(s.h).expect(404);
    // Re-adding after removal works; the removed row stays for history.
    await dispatcher.agent
      .post(`/api/v1/visits/${visit.id}/assignments`)
      .set(s.h)
      .send({ userId: tech1.userId })
      .expect(200);
    const history = await sql.query(
      `select status from visit_assignments where visit_id = $1 and user_id = $2 order by id`,
      [visit.id, tech1.userId],
    );
    expect(history.rows.map((r) => r.status)).toEqual(['removed', 'assigned']);

    const reversed = await dispatcher.agent
      .patch(`/api/v1/visits/${visit.id}`)
      .set(s.h)
      .send({ version: 1, startAt: '2030-03-26T10:00:00Z', endAt: '2030-03-26T09:00:00Z' })
      .expect(422);
    expect(reversed.body.errors[0]).toMatchObject({ path: 'body.endAt', code: 'end_before_start' });
    const half = await dispatcher.agent
      .patch(`/api/v1/visits/${visit.id}`)
      .set(s.h)
      .send({ version: 1, startAt: '2030-03-26T10:00:00Z' })
      .expect(422);
    expect(half.body.errors[0].code).toBe('window_incomplete');

    const moved = await dispatcher.agent
      .patch(`/api/v1/visits/${visit.id}`)
      .set(s.h)
      .send({ version: 1, ...at('2030-03-27T08:00:00Z', 2) })
      .expect(200);
    expect(moved.body.visits[0]).toMatchObject({
      startAt: '2030-03-27T08:00:00.000Z',
      version: 2,
    });
    const staleVisit = await dispatcher.agent
      .patch(`/api/v1/visits/${visit.id}`)
      .set(s.h)
      .send({ version: 1, instructions: 'x' })
      .expect(409);
    expect(staleVisit.body.code).toBe('edit_conflict');

    const unbooked = await dispatcher.agent
      .patch(`/api/v1/visits/${visit.id}`)
      .set(s.h)
      .send({ version: 2, startAt: null, endAt: null })
      .expect(200);
    expect(unbooked.body.status).toBe('ready');
    expect(unbooked.body.nextVisit).toBeNull();

    const cancelled = await dispatcher.agent
      .post(`/api/v1/visits/${visit.id}/cancel`)
      .set(s.h)
      .send({ version: 3, reason: 'Customer away' })
      .expect(200);
    const cancelledVisit = cancelled.body.visits.find((v: { id: string }) => v.id === visit.id);
    expect(cancelledVisit).toMatchObject({ status: 'cancelled', cancelReason: 'Customer away' });
    const closed = await dispatcher.agent
      .post(`/api/v1/visits/${visit.id}/assignments`)
      .set(s.h)
      .send({ userId: s.owner.userId })
      .expect(409);
    expect(closed.body.code).toBe('visit_closed');
  });

  it('keeps jobs and visits inside their organization', async () => {
    const s = await setup();
    const job = (await s.createJob().expect(201)).body;
    const booked = await s.owner.agent
      .post(`/api/v1/jobs/${job.id}/visits`)
      .set(s.h)
      .send({})
      .expect(201);
    const other = await ownerWithOrg();
    const oh = { 'X-Organization-Id': other.organizationId };
    await other.agent.get(`/api/v1/jobs/${job.id}`).set(oh).expect(404);
    await other.agent
      .patch(`/api/v1/visits/${booked.body.visits[0].id}`)
      .set(oh)
      .send({ version: 1, instructions: 'x' })
      .expect(404);
    await other.agent.get(`/api/v1/jobs/${job.id}`).set(s.h).expect(404);
    expect((await other.agent.get('/api/v1/jobs').set(oh).expect(200)).body.data).toEqual([]);

    const app = new pg.Client({ connectionString: inject('databaseUrls').app });
    await app.connect();
    try {
      await expect(app.query('delete from jobs where id = $1', [job.id])).rejects.toMatchObject({
        code: '42501',
      });
      await expect(app.query('delete from job_visits')).rejects.toMatchObject({ code: '42501' });
    } finally {
      await app.end();
    }
  });
});
