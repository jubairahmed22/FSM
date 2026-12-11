import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[JOB-008] equipment at customer locations', () => {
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

  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

  async function setup() {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Ellis', lastName: 'Equip' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '1 Pump Lane', city: 'Hull', countryCode: 'GB' })
        .expect(201)
    ).body;
    const other = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '2 Valve Way', city: 'Hull', countryCode: 'GB' })
        .expect(201)
    ).body;
    const createAsset = (body: object = {}) =>
      owner.agent
        .post('/api/v1/assets')
        .set(h)
        .send({ serviceLocationId: location.id, name: 'Combi boiler', ...body });
    const createJob = (serviceLocationId = location.id) =>
      owner.agent
        .post('/api/v1/jobs')
        .set(h)
        .send({ customerId: customer.id, serviceLocationId, title: 'Annual service' })
        .expect(201)
        .then((r) => r.body);
    return { owner, h, customer, location, other, createAsset, createJob };
  }

  it('adds equipment to a location without copying the customer, and reads warranty state', async () => {
    const s = await setup();
    const created = (
      await s
        .createAsset({
          category: 'Heating',
          manufacturer: 'Thermo',
          model: 'X30',
          serialNumber: 'SN-123',
          installedOn: day(-400),
          warrantyExpiresOn: day(10),
        })
        .expect(201)
    ).body;
    expect(created).toMatchObject({
      name: 'Combi boiler',
      customer: { id: s.customer.id },
      serviceLocation: { id: s.location.id, label: '1 Pump Lane, Hull' },
      warranty: 'expiring',
      status: 'active',
      lastServicedOn: null,
      history: [],
      version: 1,
    });
    const columns = await sql.query(
      `select column_name from information_schema.columns where table_name = 'assets'`,
    );
    expect(columns.rows.map((r) => r.column_name)).not.toContain('customer_id');

    const bad = await s
      .createAsset({ installedOn: day(-1), warrantyExpiresOn: day(-2) })
      .expect(422);
    expect(bad.body.errors[0].path).toBe('body.warrantyExpiresOn');
    await s.createAsset({ serviceLocationId: '00000000-0000-7000-8000-000000000000' }).expect(404);

    const updated = (
      await s.owner.agent
        .patch(`/api/v1/assets/${created.id}`)
        .set(s.h)
        .send({ version: 1, warrantyExpiresOn: day(-1) })
        .expect(200)
    ).body;
    expect(updated.warranty).toBe('expired');
    await s.owner.agent
      .patch(`/api/v1/assets/${created.id}`)
      .set(s.h)
      .send({ version: 1, name: 'Stale' })
      .expect(409);

    const listed = await s.owner.agent
      .get(`/api/v1/assets?customerId=${s.customer.id}&q=sn-1`)
      .set(s.h)
      .expect(200);
    expect(listed.body.data.map((a: { id: string }) => a.id)).toEqual([created.id]);
  });

  it('links equipment to jobs at the same location and builds a history with recorded events', async () => {
    const s = await setup();
    const boiler = (await s.createAsset().expect(201)).body;
    const elsewhere = (
      await s.createAsset({ serviceLocationId: s.other.id, name: 'Pump' }).expect(201)
    ).body;
    const job = await s.createJob();

    const wrong = await s.owner.agent
      .put(`/api/v1/jobs/${job.id}/assets`)
      .set(s.h)
      .send({ assetIds: [elsewhere.id] })
      .expect(409);
    expect(wrong.body.code).toBe('asset_elsewhere');

    const linked = await s.owner.agent
      .put(`/api/v1/jobs/${job.id}/assets`)
      .set(s.h)
      .send({ assetIds: [boiler.id] })
      .expect(200);
    expect(linked.body.data.map((a: { id: string }) => a.id)).toEqual([boiler.id]);
    const byJob = await s.owner.agent.get(`/api/v1/assets?jobId=${job.id}`).set(s.h).expect(200);
    expect(byJob.body.data).toHaveLength(1);

    // An event on a job that is not linked is refused; a future date too.
    const otherJob = await s.createJob();
    const unlinked = await s.owner.agent
      .post(`/api/v1/assets/${boiler.id}/events`)
      .set(s.h)
      .send({ type: 'repair', occurredOn: day(0), description: 'x', jobId: otherJob.id })
      .expect(422);
    expect(unlinked.body.errors[0].path).toBe('body.jobId');
    await s.owner.agent
      .post(`/api/v1/assets/${boiler.id}/events`)
      .set(s.h)
      .send({ type: 'note', occurredOn: day(5), description: 'Later' })
      .expect(422);

    await s.owner.agent
      .post(`/api/v1/assets/${boiler.id}/events`)
      .set(s.h)
      .send({ type: 'inspection', occurredOn: day(-30), description: 'Gas safety check passed' })
      .expect(201);
    const detail = (
      await s.owner.agent
        .post(`/api/v1/assets/${boiler.id}/events`)
        .set(s.h)
        .send({
          type: 'maintenance',
          occurredOn: day(0),
          description: 'Replaced filter',
          jobId: job.id,
        })
        .expect(201)
    ).body;
    expect(detail.lastServicedOn).toBe(day(0));
    expect(
      detail.history.map((e: { kind: string; type?: string; job?: { number: string } }) =>
        e.kind === 'job' ? `job ${e.job!.number}` : e.type,
      ),
    ).toEqual(['maintenance', `job ${job.number}`, 'inspection']);
    expect(detail.history[0].job).toEqual({ id: job.id, number: job.number });
    expect(detail.history[0].recordedBy).not.toBeNull();

    // A job with service recorded on it stays linked; one without can be removed.
    const keep = await s.owner.agent
      .put(`/api/v1/jobs/${job.id}/assets`)
      .set(s.h)
      .send({ assetIds: [] })
      .expect(409);
    expect(keep.body.code).toBe('asset_has_job_events');
    await s.owner.agent
      .put(`/api/v1/jobs/${otherJob.id}/assets`)
      .set(s.h)
      .send({ assetIds: [boiler.id] })
      .expect(200);
    await s.owner.agent
      .put(`/api/v1/jobs/${otherJob.id}/assets`)
      .set(s.h)
      .send({ assetIds: [] })
      .expect(200);

    // Events are append-only for the application role.
    await expect(
      sql.query(`set role fsm_app; delete from asset_events where asset_id = $1`, [boiler.id]),
    ).rejects.toThrow();
    await sql.query('reset role');

    const audit = await sql.query(
      `select action from audit_events where organization_id = $1 and action like '%asset%' order by occurred_at`,
      [s.owner.organizationId],
    );
    expect(audit.rows.map((r) => r.action)).toEqual(
      expect.arrayContaining(['asset.created', 'job.assets_changed', 'asset.event_recorded']),
    );
  });

  it('archives equipment: hidden by default, no new links or events, restorable', async () => {
    const s = await setup();
    const asset = (await s.createAsset().expect(201)).body;
    const archived = (
      await s.owner.agent
        .patch(`/api/v1/assets/${asset.id}`)
        .set(s.h)
        .send({ version: 1, status: 'archived' })
        .expect(200)
    ).body;
    expect(archived.status).toBe('archived');
    const active = await s.owner.agent
      .get(`/api/v1/assets?serviceLocationId=${s.location.id}`)
      .set(s.h)
      .expect(200);
    expect(active.body.data).toHaveLength(0);
    const all = await s.owner.agent
      .get(`/api/v1/assets?serviceLocationId=${s.location.id}&status=all`)
      .set(s.h)
      .expect(200);
    expect(all.body.data).toHaveLength(1);
    const job = await s.createJob();
    const r = await s.owner.agent
      .put(`/api/v1/jobs/${job.id}/assets`)
      .set(s.h)
      .send({ assetIds: [asset.id] })
      .expect(409);
    expect(r.body.code).toBe('asset_archived');
    await s.owner.agent
      .post(`/api/v1/assets/${asset.id}/events`)
      .set(s.h)
      .send({ type: 'note', occurredOn: day(0), description: 'x' })
      .expect(409);
    const restored = await s.owner.agent
      .patch(`/api/v1/assets/${asset.id}`)
      .set(s.h)
      .send({ version: archived.version, status: 'active' })
      .expect(200);
    expect(restored.body.status).toBe('active');
  });

  it('keeps equipment inside its organization and needs the right permissions', async () => {
    const s = await setup();
    const asset = (await s.createAsset().expect(201)).body;
    const stranger = await ownerWithOrg('Stan Stranger');
    const sh = { 'X-Organization-Id': stranger.organizationId };
    await stranger.agent.get(`/api/v1/assets/${asset.id}`).set(sh).expect(404);
    const list = await stranger.agent.get('/api/v1/assets').set(sh).expect(200);
    expect(list.body.data).toHaveLength(0);
    await stranger.agent
      .post('/api/v1/assets')
      .set(sh)
      .send({ serviceLocationId: s.location.id, name: 'Sneaky' })
      .expect(404);

    const tech = await s.owner.addMember('technician');
    await tech.agent
      .post('/api/v1/assets')
      .set(s.h)
      .send({ serviceLocationId: s.location.id, name: 'Nope' })
      .expect(403);
  });
});
