import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[PRD 5.3][PLAT-008] team role changes and deactivation', () => {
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

  it('changes a role, which takes effect on the next request, and audits it', async () => {
    const owner = await ownerWithOrg();
    const member = await owner.addMember('technician');
    await member.agent
      .get('/api/v1/members')
      .set('X-Organization-Id', owner.organizationId)
      .expect(403);

    const res = await owner.agent
      .patch(`/api/v1/members/${member.membershipId}`)
      .set('X-Organization-Id', owner.organizationId)
      .send({ roleId: owner.roleId('dispatcher') })
      .expect(200);
    expect(res.body.role.systemKey).toBe('dispatcher');
    await member.agent
      .get('/api/v1/members')
      .set('X-Organization-Id', owner.organizationId)
      .expect(200);

    const audit = await sql.query(
      `select action, metadata from audit_events where entity_id = $1`,
      [member.membershipId],
    );
    expect(audit.rows).toEqual([
      expect.objectContaining({
        action: 'membership.role_changed',
        metadata: expect.objectContaining({
          from: expect.objectContaining({ roleName: 'Technician' }),
          to: expect.objectContaining({ roleName: 'Dispatcher' }),
        }),
      }),
    ]);
  });

  it('deactivation removes access immediately; reactivation restores it', async () => {
    const owner = await ownerWithOrg();
    const member = await owner.addMember('dispatcher');
    await owner.agent
      .patch(`/api/v1/members/${member.membershipId}`)
      .set('X-Organization-Id', owner.organizationId)
      .send({ status: 'deactivated' })
      .expect(200);
    const blocked = await member.agent
      .get('/api/v1/organizations/current')
      .set('X-Organization-Id', owner.organizationId)
      .expect(404);
    expect(blocked.body.code).toBe('organization_not_found');
    const me = await member.agent.get('/api/v1/me').expect(200);
    expect(me.body.memberships).toEqual([]);

    await owner.agent
      .patch(`/api/v1/members/${member.membershipId}`)
      .set('X-Organization-Id', owner.organizationId)
      .send({ status: 'active' })
      .expect(200);
    await member.agent
      .get('/api/v1/organizations/current')
      .set('X-Organization-Id', owner.organizationId)
      .expect(200);
    const actions = await sql.query(
      `select action from audit_events where entity_id = $1 order by id`,
      [member.membershipId],
    );
    expect(actions.rows.map((r) => r.action)).toEqual([
      'membership.deactivated',
      'membership.reactivated',
    ]);
  });

  it('protects owners: admins cannot demote them, and the last owner stays', async () => {
    const owner = await ownerWithOrg();
    const admin = await owner.addMember('admin');
    const ownerMembership = (
      await owner.agent.get('/api/v1/members').set('X-Organization-Id', owner.organizationId)
    ).body.data.find((m: { user: { id: string } }) => m.user.id === owner.userId).id as string;

    const demote = await admin.agent
      .patch(`/api/v1/members/${ownerMembership}`)
      .set('X-Organization-Id', owner.organizationId)
      .send({ roleId: owner.roleId('technician') })
      .expect(403);
    expect(demote.body.code).toBe('role_not_grantable');

    const promote = await admin.agent
      .patch(`/api/v1/members/${admin.membershipId}`)
      .set('X-Organization-Id', owner.organizationId)
      .send({ roleId: owner.roleId('owner') })
      .expect(409);
    expect(promote.body.code).toBe('cannot_change_self');

    // A second owner may demote the first.
    const second = await owner.addMember('owner');
    await second.agent
      .patch(`/api/v1/members/${ownerMembership}`)
      .set('X-Organization-Id', owner.organizationId)
      .send({ roleId: owner.roleId('admin') })
      .expect(200);

    // Someone holding every owner permission still cannot remove the last active owner.
    await sql.query(
      `insert into role_permissions (organization_id, role_id, permission_key)
       values ($1, $2, 'subscription.manage')`,
      [owner.organizationId, owner.roleId('admin')],
    );
    const last = await admin.agent
      .patch(`/api/v1/members/${second.membershipId}`)
      .set('X-Organization-Id', owner.organizationId)
      .send({ status: 'deactivated' })
      .expect(409);
    expect(last.body.code).toBe('last_owner');
  });

  it('[PRD 11.2] cannot change a membership of another organization', async () => {
    const a = await ownerWithOrg();
    const b = await ownerWithOrg();
    const member = await a.addMember('technician');
    const res = await b.agent
      .patch(`/api/v1/members/${member.membershipId}`)
      .set('X-Organization-Id', b.organizationId)
      .send({ status: 'deactivated' })
      .expect(404);
    expect(res.body.code).toBe('member_not_found');
  });
});
