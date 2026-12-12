import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[CFG-002] custom job statuses', () => {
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
    const status = (body: object) => owner.agent.post('/api/v1/job-statuses').set(h).send(body);
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Cy', lastName: 'Stage' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '1 Stage Rd', city: 'Leeds', countryCode: 'GB' })
        .expect(201)
    ).body;
    const createJob = async () =>
      (
        await owner.agent
          .post('/api/v1/jobs')
          .set(h)
          .send({ customerId: customer.id, serviceLocationId: location.id, title: 'Boiler' })
          .expect(201)
      ).body;
    return { owner, h, status, createJob };
  }

  it('lets managers define custom statuses under fixed statuses with unique names and limits', async () => {
    const { owner, h, status } = await setup();
    const parts = (await status({ baseStatus: 'on_hold', name: 'Waiting for parts' }).expect(201))
      .body;
    expect(parts).toMatchObject({
      baseStatus: 'on_hold',
      name: 'Waiting for parts',
      archived: false,
      jobCount: 0,
      position: 0,
      version: 1,
    });
    await status({ baseStatus: 'draft', name: 'WAITING FOR PARTS' })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('name_taken'));
    await status({ baseStatus: 'draft', name: '' }).expect(422);
    await status({ baseStatus: 'paid', name: 'Nope' }).expect(422);
    const viewer = await owner.addMember('technician', 'Tia Tech');
    await viewer.agent
      .post('/api/v1/job-statuses')
      .set(h)
      .send({ baseStatus: 'draft', name: 'Mine' })
      .expect(403);
    // Every member reads them, since job screens show them.
    const listed = await viewer.agent.get('/api/v1/job-statuses').set(h).expect(200);
    expect(listed.body.data.map((s: { name: string }) => s.name)).toEqual(['Waiting for parts']);

    for (let i = 1; i < 10; i++)
      await status({ baseStatus: 'on_hold', name: `Hold ${i}` }).expect(201);
    await status({ baseStatus: 'on_hold', name: 'Hold 10' })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('too_many_custom_statuses'));
    // Archiving frees a place; restoring past the limit is refused.
    const archived = await owner.agent
      .patch(`/api/v1/job-statuses/${parts.id}`)
      .set(h)
      .send({ archived: true, version: 1 })
      .expect(200);
    expect(archived.body).toMatchObject({ archived: true, version: 2 });
    await status({ baseStatus: 'on_hold', name: 'Waiting for parts' }).expect(201);
    await owner.agent
      .patch(`/api/v1/job-statuses/${parts.id}`)
      .set(h)
      .send({ archived: false, version: 2 })
      .expect(409);
    await owner.agent
      .patch(`/api/v1/job-statuses/${parts.id}`)
      .set(h)
      .send({ name: 'Stale', version: 1 })
      .expect(409);

    // The fixed status of a custom status never changes, even below the API.
    await expect(
      sql.query(`update job_custom_statuses set base_status = 'ready' where id = $1`, [parts.id]),
    ).rejects.toMatchObject({ code: '23514' });
    const { rows } = await sql.query(
      `select action from audit_events where entity_id = $1 order by occurred_at`,
      [parts.id],
    );
    expect(rows.map((r) => r.action)).toEqual(['job_status.created', 'job_status.archived']);
  });

  it('shows a custom status on a job within its fixed status and clears it when the status moves', async () => {
    const { owner, h, status, createJob } = await setup();
    const permit = (await status({ baseStatus: 'ready', name: 'Awaiting permit' }).expect(201))
      .body;
    const parts = (await status({ baseStatus: 'on_hold', name: 'Waiting for parts' }).expect(201))
      .body;
    // A job created directly starts ready.
    const job = await createJob();
    expect(job).toMatchObject({ status: 'ready', customStatus: null });
    const set = (body: object) =>
      owner.agent.put(`/api/v1/jobs/${job.id}/custom-status`).set(h).send(body);

    await set({ customStatusId: parts.id, version: job.version })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('custom_status_mismatch'));
    const labelled = (await set({ customStatusId: permit.id, version: job.version }).expect(200))
      .body;
    expect(labelled).toMatchObject({
      status: 'ready',
      customStatus: { id: permit.id, name: 'Awaiting permit', archived: false },
      version: job.version + 1,
    });
    await set({ customStatusId: null, version: job.version }).expect(409);

    const filtered = await owner.agent
      .get('/api/v1/jobs')
      .query({ customStatusId: permit.id })
      .set(h)
      .expect(200);
    expect(filtered.body.data.map((j: { id: string }) => j.id)).toEqual([job.id]);
    expect(filtered.body.data[0].customStatus.name).toBe('Awaiting permit');

    // Moving the fixed status clears the custom one, which belonged to the old status.
    const held = (
      await owner.agent
        .post(`/api/v1/jobs/${job.id}/status`)
        .set(h)
        .send({ action: 'hold', reason: 'Parts on order', version: labelled.version })
        .expect(200)
    ).body;
    expect(held).toMatchObject({ status: 'on_hold', customStatus: null });
    const waiting = (await set({ customStatusId: parts.id, version: held.version }).expect(200))
      .body;

    // Renaming shows the new name on jobs; the audit keeps the name it had.
    await owner.agent
      .patch(`/api/v1/job-statuses/${parts.id}`)
      .set(h)
      .send({ name: 'Parts on order', version: 1 })
      .expect(200);
    // Archiving keeps it on jobs that have it, but it cannot be chosen again.
    const archived = await owner.agent
      .patch(`/api/v1/job-statuses/${parts.id}`)
      .set(h)
      .send({ archived: true, version: 2 })
      .expect(200);
    expect(archived.body).toMatchObject({ archived: true, jobCount: 1 });
    const kept = (await owner.agent.get(`/api/v1/jobs/${job.id}`).set(h).expect(200)).body;
    expect(kept.customStatus).toEqual({ id: parts.id, name: 'Parts on order', archived: true });
    const other = await createJob();
    const otherOnHold = (
      await owner.agent
        .post(`/api/v1/jobs/${other.id}/status`)
        .set(h)
        .send({ action: 'hold', reason: 'Waiting', version: other.version })
        .expect(200)
    ).body;
    await owner.agent
      .put(`/api/v1/jobs/${other.id}/custom-status`)
      .set(h)
      .send({ customStatusId: parts.id, version: otherOnHold.version })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('custom_status_archived'));

    const cleared = await set({ customStatusId: null, version: waiting.version }).expect(200);
    expect(cleared.body.customStatus).toBeNull();

    const reader = await owner.addMember('read_only', 'Rae Reader');
    await reader.agent
      .put(`/api/v1/jobs/${job.id}/custom-status`)
      .set(h)
      .send({ customStatusId: null, version: cleared.body.version })
      .expect(403);

    const { rows } = await sql.query(
      `select metadata from audit_events where entity_id = $1 and action = 'job.custom_status_changed'
       order by occurred_at`,
      [job.id],
    );
    expect(rows.map((r) => [r.metadata.from, r.metadata.to])).toEqual([
      [null, 'Awaiting permit'],
      [null, 'Waiting for parts'],
      ['Parts on order', null],
    ]);

    // The database itself refuses a custom status from another fixed status.
    await expect(
      sql.query(`update jobs set custom_status_id = $2 where id = $1`, [job.id, permit.id]),
    ).rejects.toMatchObject({ code: '23503' });
  });
});
