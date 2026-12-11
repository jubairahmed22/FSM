import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[ORG-005] branches and member branch scope', () => {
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
    const branches = async () =>
      (await owner.agent.get('/api/v1/branches').set(h).expect(200)).body.data as {
        id: string;
        name: string;
        isDefault: boolean;
        version: number;
        scopedMembers: number;
      }[];
    const [main] = await branches();
    const north = (
      await owner.agent
        .post('/api/v1/branches')
        .set(h)
        .send({
          name: 'North',
          timezone: 'Europe/London',
          line1: '1 High St',
          city: 'Leeds',
          countryCode: 'gb',
        })
        .expect(201)
    ).body;
    return { owner, h, branches, main: main!, north };
  }

  it('adds, edits and lists branches; names are unique; the default cannot be archived', async () => {
    const s = await setup();
    expect(s.main.isDefault).toBe(true);
    expect(s.north).toMatchObject({ name: 'North', countryCode: 'GB', status: 'active' });
    await s.owner.agent
      .post('/api/v1/branches')
      .set(s.h)
      .send({ name: 'North', timezone: 'Europe/London' })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('branch_name_taken'));
    expect((await s.branches()).map((b) => b.name)).toEqual([s.main.name, 'North']);

    const renamed = await s.owner.agent
      .patch(`/api/v1/branches/${s.north.id}`)
      .set(s.h)
      .send({ name: 'Leeds', version: s.north.version })
      .expect(200);
    expect(renamed.body).toMatchObject({ name: 'Leeds', version: s.north.version + 1 });
    await s.owner.agent
      .patch(`/api/v1/branches/${s.north.id}`)
      .set(s.h)
      .send({ name: 'Stale', version: s.north.version })
      .expect(409);
    await s.owner.agent
      .patch(`/api/v1/branches/${s.main.id}`)
      .set(s.h)
      .send({ status: 'archived', version: s.main.version })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('default_branch'));

    const { rows } = await sql.query(
      `select action from audit_events where entity_id = $1 order by occurred_at`,
      [s.north.id],
    );
    expect(rows.map((r) => r.action)).toEqual(['branch.created', 'branch.updated']);
  });

  it('limits a scoped member to their branch and keeps work in the customer branch', async () => {
    const s = await setup();
    const dispatcher = await s.owner.addMember('dispatcher');
    const members = (await s.owner.agent.get('/api/v1/members').set(s.h).expect(200)).body.data as {
      id: string;
      version: number;
    }[];
    const membership = members.find((m) => m.id === dispatcher.membershipId)!;

    // Customers in each branch, created by the owner (who sees every branch).
    const customer = async (lastName: string, branchId?: string) =>
      (
        await s.owner.agent
          .post('/api/v1/customers')
          .set(s.h)
          .send({ customerType: 'individual', firstName: 'Pat', lastName, branchId })
          .expect(201)
      ).body;
    const southern = await customer('South');
    const northern = await customer('North', s.north.id);
    expect(southern.branch).toEqual({ id: s.main.id, name: s.main.name });
    expect(northern.branch).toEqual({ id: s.north.id, name: 'North' });

    // Work for a customer follows the customer's branch.
    const location = (
      await s.owner.agent
        .post(`/api/v1/customers/${northern.id}/locations`)
        .set(s.h)
        .send({ line1: '9 Work Rd', city: 'Leeds', countryCode: 'GB' })
        .expect(201)
    ).body;
    const job = await s.owner.agent
      .post('/api/v1/jobs')
      .set(s.h)
      .send({ customerId: northern.id, serviceLocationId: location.id, title: 'Boiler service' })
      .expect(201);
    const { rows: jobRows } = await sql.query(`select branch_id from jobs where id = $1`, [
      job.body.id,
    ]);
    expect(jobRows[0].branch_id).toBe(s.north.id);

    const scoped = await s.owner.agent
      .patch(`/api/v1/members/${dispatcher.membershipId}/profile`)
      .set(s.h)
      .send({ branchScope: [s.north.id], version: membership.version })
      .expect(200);
    expect(scoped.body.branchScope).toEqual([{ id: s.north.id, name: 'North' }]);

    const dh = s.h;
    const visible = (await dispatcher.agent.get('/api/v1/customers').set(dh).expect(200)).body
      .data as { id: string }[];
    expect(visible.map((c) => c.id)).toEqual([northern.id]);
    await dispatcher.agent.get(`/api/v1/customers/${southern.id}`).set(dh).expect(404);
    await dispatcher.agent.get(`/api/v1/jobs/${job.body.id}`).set(dh).expect(200);
    expect(
      (
        (await dispatcher.agent.get('/api/v1/branches').set(dh).expect(200)).body.data as {
          id: string;
        }[]
      ).map((b) => b.id),
    ).toEqual([s.north.id]);

    // New customers land in the member's branch; another branch is refused.
    const own = await dispatcher.agent
      .post('/api/v1/customers')
      .set(dh)
      .send({ customerType: 'individual', firstName: 'Sam', lastName: 'Scoped' })
      .expect(201);
    expect(own.body.branch.id).toBe(s.north.id);
    await dispatcher.agent
      .post('/api/v1/customers')
      .set(dh)
      .send({ customerType: 'individual', firstName: 'Sam', lastName: 'Else', branchId: s.main.id })
      .expect(422)
      .expect((r) => expect(r.body.code).toBe('branch_unavailable'));

    // The only branch of a member cannot be archived.
    const north = (await s.branches()).find((b) => b.id === s.north.id)!;
    expect(north.scopedMembers).toBe(1);
    await s.owner.agent
      .patch(`/api/v1/branches/${s.north.id}`)
      .set(s.h)
      .send({ status: 'archived', version: north.version })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('branch_in_use'));

    // Back to every branch.
    const reset = await s.owner.agent
      .patch(`/api/v1/members/${dispatcher.membershipId}/profile`)
      .set(s.h)
      .send({ branchScope: null, version: scoped.body.version })
      .expect(200);
    expect(reset.body.branchScope).toBeNull();
    expect(
      (await dispatcher.agent.get('/api/v1/customers').set(dh).expect(200)).body.data,
    ).toHaveLength(3);
  });

  it('refuses unknown branches in a scope, and limiting your own access', async () => {
    const s = await setup();
    const own = (
      (await s.owner.agent.get('/api/v1/members').set(s.h).expect(200)).body.data as {
        id: string;
        version: number;
        user: { email: string };
      }[]
    ).find((m) => m.user.email === s.owner.email)!;
    await s.owner.agent
      .patch(`/api/v1/members/${own.id}/profile`)
      .set(s.h)
      .send({ branchScope: [s.north.id], version: own.version })
      .expect(403);
    const tech = await s.owner.addMember('technician');
    const members = (await s.owner.agent.get('/api/v1/members').set(s.h).expect(200)).body.data as {
      id: string;
      version: number;
    }[];
    const m = members.find((x) => x.id === tech.membershipId)!;
    await s.owner.agent
      .patch(`/api/v1/members/${tech.membershipId}/profile`)
      .set(s.h)
      .send({ branchScope: ['00000000-0000-4000-8000-000000000000'], version: m.version })
      .expect(422);
  });
});
