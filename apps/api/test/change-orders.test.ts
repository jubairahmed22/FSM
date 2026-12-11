import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[JOB-007] change orders', () => {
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

  const extra = {
    title: 'Replace corroded valve',
    description: 'Found during the service.',
    lines: [
      {
        itemType: 'material',
        name: 'Valve',
        quantity: '1',
        unitPrice: '40',
        taxTreatment: 'taxable',
      },
    ],
  };

  async function setup() {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Cora', lastName: 'Change' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '3 Extra St', city: 'York', countryCode: 'GB' })
        .expect(201)
    ).body;
    const job = (
      await owner.agent
        .post('/api/v1/jobs')
        .set(h)
        .send({
          customerId: customer.id,
          serviceLocationId: location.id,
          title: 'Boiler service',
          taxRate: '20',
          lines: [
            {
              itemType: 'service',
              name: 'Service',
              quantity: '1',
              unitPrice: '100',
              taxTreatment: 'taxable',
            },
          ],
        })
        .expect(201)
    ).body;
    const base = `/api/v1/jobs/${job.id}/change-orders`;
    const create = (body: object = extra) => owner.agent.post(base).set(h).send(body);
    const decide = (id: string, body: object) =>
      owner.agent.post(`${base}/${id}/decision`).set(h).send(body);
    const getJob = () =>
      owner.agent
        .get(`/api/v1/jobs/${job.id}`)
        .set(h)
        .expect(200)
        .then((r) => r.body);
    return { owner, h, job, base, create, decide, getJob };
  }

  it('prices extra work separately and adds it to the job only once the customer approves', async () => {
    const s = await setup();
    const co = (await s.create().expect(201)).body;
    expect(co).toMatchObject({
      number: 1,
      title: 'Replace corroded valve',
      status: 'pending',
      approval: null,
      lines: [{ name: 'Valve', lineTotal: '40.00' }],
      totals: { subtotal: '40.00', tax: '8.00', total: '48.00' },
      createdBy: { name: 'Olive Owner' },
      version: 1,
    });
    // Pending work does not touch the job's billable scope.
    let job = await s.getJob();
    expect(job.totals.total).toBe('120.00');
    expect(job.lines).toHaveLength(1);

    const second = (await s.create({ ...extra, title: 'Flush system' }).expect(201)).body;
    expect(second.number).toBe(2);

    const noName = await s
      .decide(co.id, { decision: 'approve', approval: 'customer', version: 1 })
      .expect(422);
    expect(noName.body.errors[0].path).toBe('body.approverName');

    const approved = (
      await s
        .decide(co.id, {
          decision: 'approve',
          approval: 'customer',
          approverName: 'Cora Change',
          note: 'Agreed on site',
          version: 1,
        })
        .expect(200)
    ).body;
    expect(approved).toMatchObject({
      status: 'approved',
      approval: 'customer',
      approverName: 'Cora Change',
      decisionNote: 'Agreed on site',
      decidedBy: { name: 'Olive Owner' },
      version: 2,
    });
    expect(approved.decidedAt).not.toBeNull();
    job = await s.getJob();
    expect(job.totals).toMatchObject({ subtotal: '140.00', tax: '28.00', total: '168.00' });
    expect(job.lines.map((l: { name: string }) => l.name)).toEqual(['Service', 'Valve']);
    expect(job.version).toBe(2);

    const again = await s.decide(co.id, { decision: 'decline', version: 2 }).expect(409);
    expect(again.body.code).toBe('change_order_decided');
    const stale = await s.decide(second.id, { decision: 'cancel', version: 9 }).expect(409);
    expect(stale.body.code).toBe('edit_conflict');

    const list = (await s.owner.agent.get(s.base).set(s.h).expect(200)).body.data;
    expect(list.map((c: { number: number; status: string }) => [c.number, c.status])).toEqual([
      [2, 'pending'],
      [1, 'approved'],
    ]);
  });

  it('records an emergency override only with a reason, and declines or cancels without changing the job', async () => {
    const s = await setup();
    const a = (await s.create().expect(201)).body;
    const b = (await s.create().expect(201)).body;
    const c = (await s.create().expect(201)).body;

    const noReason = await s
      .decide(a.id, { decision: 'approve', approval: 'emergency_override', version: 1 })
      .expect(422);
    expect(noReason.body.errors[0].path).toBe('body.note');
    const overridden = (
      await s
        .decide(a.id, {
          decision: 'approve',
          approval: 'emergency_override',
          note: 'Gas leak, customer unreachable',
          version: 1,
        })
        .expect(200)
    ).body;
    expect(overridden).toMatchObject({
      status: 'approved',
      approval: 'emergency_override',
      approverName: null,
      decisionNote: 'Gas leak, customer unreachable',
    });

    await s.decide(b.id, { decision: 'decline', note: 'Too expensive', version: 1 }).expect(200);
    await s.decide(c.id, { decision: 'cancel', version: 1 }).expect(200);
    const job = await s.getJob();
    expect(job.totals.total).toBe('168.00');
    expect(job.lines).toHaveLength(2);

    const { rows } = await sql.query<{ action: string }>(
      `select action from audit_events where entity_id = $1 and action like 'job.change_order%' order by id`,
      [s.job.id],
    );
    expect(rows.map((r) => r.action)).toEqual([
      'job.change_order_created',
      'job.change_order_created',
      'job.change_order_created',
      'job.change_order_override',
      'job.change_order_declined',
      'job.change_order_cancelled',
    ]);

    // Decided change orders are frozen in the database as well.
    await expect(
      sql.query(`update job_change_orders set title = 'x' where id = $1`, [a.id]),
    ).rejects.toThrow();
  });

  it('refuses new or approved work on a closed job and validates the lines', async () => {
    const s = await setup();
    const pending = (await s.create().expect(201)).body;
    const empty = await s.create({ ...extra, lines: [] }).expect(422);
    expect(empty.body.errors[0].path).toBe('body.lines');

    await s.owner.agent
      .post(`/api/v1/jobs/${s.job.id}/status`)
      .set(s.h)
      .send({ action: 'cancel', reason: 'Customer moved', version: 1 })
      .expect(200);
    const closed = await s.create().expect(409);
    expect(closed.body.code).toBe('job_not_editable');
    const late = await s
      .decide(pending.id, {
        decision: 'approve',
        approval: 'customer',
        approverName: 'Cora',
        version: 1,
      })
      .expect(409);
    expect(late.body.code).toBe('job_not_editable');
    // A pending change order on a closed job can still be cancelled.
    await s.decide(pending.id, { decision: 'cancel', version: 1 }).expect(200);
  });

  it('keeps change orders inside the organization', async () => {
    const s = await setup();
    const co = (await s.create().expect(201)).body;
    const other = await ownerWithOrg();
    await other.agent.get(s.base).set({ 'X-Organization-Id': other.organizationId }).expect(404);
    await other.agent
      .post(`${s.base}/${co.id}/decision`)
      .set({ 'X-Organization-Id': other.organizationId })
      .send({ decision: 'cancel', version: 1 })
      .expect(404);
  });
});
