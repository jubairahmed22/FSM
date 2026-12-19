import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

interface Role {
  id: string;
  name: string;
  systemKey: string | null;
  permissions: string[];
  memberCount: number;
  version: number;
}

describe('[PRD 5.2] roles and permissions (roles.manage)', () => {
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
    const list = async (agent = owner.agent) =>
      (await agent.get('/api/v1/roles').set(h).expect(200)).body.data as Role[];
    const byKey = async (key: string) => (await list()).find((r) => r.systemKey === key)!;
    return { owner, h, list, byKey };
  }

  it('creates a custom role a member can hold, and its permissions take effect at once', async () => {
    const s = await setup();
    const created = await s.owner.agent
      .post('/api/v1/roles')
      .set(s.h)
      .send({
        name: 'Estimator',
        description: 'Prices work',
        permissions: ['quote.read', 'customer.read', 'quote.read', 'quote.create'],
      })
      .expect(201);
    expect(created.body).toMatchObject({
      name: 'Estimator',
      systemKey: null,
      description: 'Prices work',
      permissions: ['customer.read', 'quote.create', 'quote.read'],
      memberCount: 0,
      version: 1,
    });
    const role: Role = created.body;

    await s.owner.agent
      .post('/api/v1/roles')
      .set(s.h)
      .send({ name: 'estimator', permissions: [] })
      .expect(422);
    await s.owner.agent
      .post('/api/v1/roles')
      .set(s.h)
      .send({ name: 'Nonsense', permissions: ['quote.fly'] })
      .expect(422);

    const member = await s.owner.addMember('technician', 'Esme Estimate');
    await s.owner.agent
      .patch(`/api/v1/members/${member.membershipId}`)
      .set(s.h)
      .send({ roleId: role.id })
      .expect(200);
    await member.agent.get('/api/v1/quotes').set(s.h).expect(200);
    expect((await s.list()).find((r) => r.id === role.id)!.memberCount).toBe(1);

    const updated = await s.owner.agent
      .put(`/api/v1/roles/${role.id}`)
      .set(s.h)
      .send({ name: 'Estimator', description: 'Prices work', permissions: [], version: 1 })
      .expect(200);
    expect(updated.body).toMatchObject({ permissions: [], version: 2 });
    await member.agent.get('/api/v1/quotes').set(s.h).expect(403);

    // A stale version is refused.
    await s.owner.agent
      .put(`/api/v1/roles/${role.id}`)
      .set(s.h)
      .send({ name: 'Estimator', permissions: ['quote.read'], version: 1 })
      .expect(409);

    // Delete only once nobody holds it.
    const inUse = await s.owner.agent.delete(`/api/v1/roles/${role.id}`).set(s.h).expect(409);
    expect(inUse.body.code).toBe('role_in_use');
    await s.owner.agent
      .patch(`/api/v1/members/${member.membershipId}`)
      .set(s.h)
      .send({ roleId: (await s.byKey('technician')).id })
      .expect(200);
    await s.owner.agent.delete(`/api/v1/roles/${role.id}`).set(s.h).expect(204);
    expect((await s.list()).some((r) => r.id === role.id)).toBe(false);

    const audit = await sql.query(
      `select action, metadata from audit_events where entity_id = $1 order by occurred_at`,
      [role.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual([
      'role.created',
      'role.updated',
      'role.deleted',
    ]);
    expect(audit.rows[1].metadata).toMatchObject({
      added: [],
      removed: ['customer.read', 'quote.create', 'quote.read'],
    });
  });

  it('edits built-in roles but keeps their names, and never the Owner role', async () => {
    const s = await setup();
    const dispatcher = await s.byKey('dispatcher');
    expect(dispatcher.permissions).not.toContain('invoice.issue');
    const renamed = await s.owner.agent
      .put(`/api/v1/roles/${dispatcher.id}`)
      .set(s.h)
      .send({ name: 'Coordinator', permissions: dispatcher.permissions, version: 1 })
      .expect(422);
    expect(renamed.body.errors[0]).toMatchObject({ path: 'body.name', code: 'system_role_name' });
    const granted = await s.owner.agent
      .put(`/api/v1/roles/${dispatcher.id}`)
      .set(s.h)
      .send({
        name: 'Dispatcher',
        description: 'Office',
        permissions: [...dispatcher.permissions, 'invoice.issue'],
        version: dispatcher.version,
      })
      .expect(200);
    expect(granted.body.permissions).toContain('invoice.issue');

    const owner = await s.byKey('owner');
    const locked = await s.owner.agent
      .put(`/api/v1/roles/${owner.id}`)
      .set(s.h)
      .send({ name: 'Owner', permissions: [], version: owner.version })
      .expect(409);
    expect(locked.body.code).toBe('role_locked');
    await s.owner.agent.delete(`/api/v1/roles/${dispatcher.id}`).set(s.h).expect(409);
  });

  it('never lets anyone hand out access they lack, or change their own role', async () => {
    const s = await setup();
    const admin = await s.owner.addMember('admin', 'Ada Admin');
    const adminRole = await s.byKey('admin');
    expect(adminRole.permissions).toContain('roles.manage');
    expect(adminRole.permissions).not.toContain('subscription.manage');

    const escalate = await admin.agent
      .post('/api/v1/roles')
      .set(s.h)
      .send({ name: 'Billing', permissions: ['subscription.manage'] })
      .expect(403);
    expect(escalate.body.code).toBe('role_not_grantable');

    const own = await admin.agent
      .put(`/api/v1/roles/${adminRole.id}`)
      .set(s.h)
      .send({ name: 'Admin', permissions: [], version: adminRole.version })
      .expect(409);
    expect(own.body.code).toBe('own_role');

    // The admin can build a role from what they hold.
    await admin.agent
      .post('/api/v1/roles')
      .set(s.h)
      .send({ name: 'Viewer', permissions: ['customer.read'] })
      .expect(201);

    const dispatcher = await s.owner.addMember('dispatcher', 'Dee Dispatch');
    await dispatcher.agent
      .post('/api/v1/roles')
      .set(s.h)
      .send({ name: 'Mine', permissions: [] })
      .expect(403);
  });
});
