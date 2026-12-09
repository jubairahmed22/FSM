import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createTestApp } from './helpers.js';

const ORIGIN = 'http://localhost:3000';
const PASSWORD = 'correct horse battery staple';
let seq = 0;
const unique = (p: string) => `${p}-${process.pid}-${Date.now()}-${++seq}`;

type Agent = ReturnType<typeof request.agent>;

describe('[ORG-003] invitations', () => {
  let app: INestApplication;
  let sql: pg.Client;

  async function signUp(email = `${unique('user')}@example.test`, name = 'Test User') {
    const agent = request.agent(app.getHttpServer());
    const res = await agent
      .post('/api/auth/sign-up/email')
      .set('Origin', ORIGIN)
      .send({ email, password: PASSWORD, name });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return { agent, email, userId: res.body.user.id as string };
  }

  async function ownerWithOrg() {
    const owner = await signUp(undefined, 'Olive Owner');
    const res = await owner.agent.post('/api/v1/organizations').send({
      name: 'Acme Heating Ltd',
      displayName: 'Acme Heating',
      slug: unique('acme').toLowerCase(),
      countryCode: 'GB',
      defaultCurrency: 'GBP',
      timezone: 'Europe/London',
      locale: 'en-GB',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const organizationId = res.body.id as string;
    const roles = await owner.agent
      .get('/api/v1/roles')
      .set('X-Organization-Id', organizationId)
      .expect(200);
    const roleId = (key: string) =>
      (roles.body.data as { id: string; systemKey: string }[]).find((r) => r.systemKey === key)!.id;
    return { ...owner, organizationId, roleId };
  }

  const invite = (agent: Agent, organizationId: string, email: string, roleId: string) =>
    agent
      .post('/api/v1/invitations')
      .set('X-Organization-Id', organizationId)
      .send({ email, roleId });

  /** The raw token only exists in the email; read it back from the queued email payload. */
  async function tokenFor(invitationId: string) {
    const { rows } = await sql.query<{ payload: { acceptUrl: string } }>(
      `select payload from outbox_events
       where aggregate_id = $1 and event_type = 'invitation.email_requested'
       order by id desc limit 1`,
      [invitationId],
    );
    return rows[0]!.payload.acceptUrl.split('#')[1]!;
  }

  async function invited(roleKey = 'dispatcher') {
    const owner = await ownerWithOrg();
    const email = `${unique('invitee')}@example.test`;
    const res = await invite(owner.agent, owner.organizationId, email, owner.roleId(roleKey));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return {
      owner,
      email,
      invitationId: res.body.id as string,
      token: await tokenFor(res.body.id),
    };
  }

  beforeAll(async () => {
    app = await createTestApp();
    sql = new pg.Client({ connectionString: inject('databaseUrls').migrator });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.end();
    await app.close();
  });

  it('creates a pending invitation, audits it and queues the email with a fragment link', async () => {
    const { owner, email, invitationId, token } = await invited();
    const list = await owner.agent
      .get('/api/v1/invitations')
      .set('X-Organization-Id', owner.organizationId)
      .expect(200);
    expect(list.body.data).toEqual([
      expect.objectContaining({
        id: invitationId,
        email,
        status: 'pending',
        role: expect.objectContaining({ name: 'Dispatcher' }),
        invitedBy: expect.objectContaining({ name: 'Olive Owner' }),
      }),
    ]);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const stored = await sql.query(`select token_hash from invitations where id = $1`, [
      invitationId,
    ]);
    expect(stored.rows[0].token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.rows[0].token_hash).not.toContain(token);

    const audit = await sql.query(
      `select action, metadata from audit_events where entity_id = $1`,
      [invitationId],
    );
    expect(audit.rows).toEqual([
      expect.objectContaining({
        action: 'invitation.created',
        metadata: expect.objectContaining({ email }),
      }),
    ]);
    const outbox = await sql.query(`select payload from outbox_events where aggregate_id = $1`, [
      invitationId,
    ]);
    expect(outbox.rows[0].payload).toMatchObject({
      to: email,
      organizationDisplayName: 'Acme Heating',
      roleName: 'Dispatcher',
      inviterName: 'Olive Owner',
      acceptUrl: expect.stringMatching(/^http:\/\/localhost:3000\/invite#/),
    });
  });

  it('previews a link without a session and hides unknown tokens', async () => {
    const { email, token } = await invited();
    const server = request(app.getHttpServer());
    const res = await server.post('/api/v1/invitations/preview').send({ token }).expect(200);
    expect(res.body).toEqual({
      organizationDisplayName: 'Acme Heating',
      roleName: 'Dispatcher',
      inviterName: 'Olive Owner',
      email,
      status: 'pending',
    });
    const unknown = await server
      .post('/api/v1/invitations/preview')
      .send({ token: 'A'.repeat(43) })
      .expect(404);
    expect(unknown.body.code).toBe('invitation_not_found');
    await server.post('/api/v1/invitations/preview').send({ token: 'short' }).expect(422);
  });

  it('lets the invited address join with the invited role, once', async () => {
    const { owner, email, invitationId, token } = await invited();
    const invitee = await signUp(email, 'Dana Dispatcher');
    const accepted = await invitee.agent
      .post('/api/v1/invitations/accept')
      .send({ token })
      .expect(200);
    expect(accepted.body).toEqual({ organizationId: owner.organizationId });

    const me = await invitee.agent.get('/api/v1/me').expect(200);
    expect(me.body.memberships).toEqual([
      expect.objectContaining({
        organizationId: owner.organizationId,
        role: expect.objectContaining({ systemKey: 'dispatcher' }),
      }),
    ]);
    // Retrying (double-click, network retry) is harmless.
    await invitee.agent.post('/api/v1/invitations/accept').send({ token }).expect(200);

    const members = await owner.agent
      .get('/api/v1/members')
      .set('X-Organization-Id', owner.organizationId)
      .expect(200);
    expect(members.body.data.map((m: { user: { email: string } }) => m.user.email)).toContain(
      email,
    );

    const audit = await sql.query(
      `select action from audit_events where entity_id = $1 order by id`,
      [invitationId],
    );
    expect(audit.rows.map((r) => r.action)).toEqual(['invitation.created', 'invitation.accepted']);
    const pending = await owner.agent
      .get('/api/v1/invitations')
      .set('X-Organization-Id', owner.organizationId)
      .expect(200);
    expect(pending.body.data).toEqual([]);

    const again = await invite(
      owner.agent,
      owner.organizationId,
      email,
      owner.roleId('technician'),
    );
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('already_member');
  });

  it('refuses a different signed-in address, and requires a session', async () => {
    const { token } = await invited();
    await request(app.getHttpServer())
      .post('/api/v1/invitations/accept')
      .send({ token })
      .expect(401);
    const stranger = await signUp();
    const res = await stranger.agent.post('/api/v1/invitations/accept').send({ token }).expect(403);
    expect(res.body.code).toBe('invitation_email_mismatch');
  });

  it('expired, revoked and replaced links stop working', async () => {
    const expired = await invited();
    await sql.query(
      `update invitations set expires_at = now() - interval '1 minute' where id = $1`,
      [expired.invitationId],
    );
    const expiredUser = await signUp(expired.email);
    const e = await expiredUser.agent
      .post('/api/v1/invitations/accept')
      .send({ token: expired.token })
      .expect(409);
    expect(e.body.code).toBe('invitation_expired');

    const revoked = await invited();
    await revoked.owner.agent
      .post(`/api/v1/invitations/${revoked.invitationId}/revoke`)
      .set('X-Organization-Id', revoked.owner.organizationId)
      .expect(200);
    const revokedUser = await signUp(revoked.email);
    const r = await revokedUser.agent
      .post('/api/v1/invitations/accept')
      .send({ token: revoked.token })
      .expect(409);
    expect(r.body.code).toBe('invitation_closed');

    const resent = await invited();
    const res = await resent.owner.agent
      .post(`/api/v1/invitations/${resent.invitationId}/resend`)
      .set('X-Organization-Id', resent.owner.organizationId)
      .expect(200);
    expect(res.body.status).toBe('pending');
    const freshToken = await tokenFor(resent.invitationId);
    expect(freshToken).not.toBe(resent.token);
    const resentUser = await signUp(resent.email);
    await resentUser.agent
      .post('/api/v1/invitations/accept')
      .send({ token: resent.token })
      .expect(404);
    await resentUser.agent
      .post('/api/v1/invitations/accept')
      .send({ token: freshToken })
      .expect(200);
  });

  it('re-inviting an address replaces the open invitation', async () => {
    const first = await invited();
    const second = await invite(
      first.owner.agent,
      first.owner.organizationId,
      first.email,
      first.owner.roleId('finance'),
    ).expect(201);
    const list = await first.owner.agent
      .get('/api/v1/invitations')
      .set('X-Organization-Id', first.owner.organizationId)
      .expect(200);
    expect(list.body.data.map((i: { id: string }) => i.id)).toEqual([second.body.id]);
    const user = await signUp(first.email);
    await user.agent.post('/api/v1/invitations/accept').send({ token: first.token }).expect(409);
  });

  it('[PRD 5.3] needs users.invite and cannot grant more than the inviter holds', async () => {
    const { owner } = await invited();
    // An admin may invite, but not as owner (subscription.manage is owner-only).
    const adminInvite = await invited('admin');
    const admin = await signUp(adminInvite.email);
    await admin.agent
      .post('/api/v1/invitations/accept')
      .send({ token: adminInvite.token })
      .expect(200);
    const orgId = adminInvite.owner.organizationId;
    const escalate = await invite(
      admin.agent,
      orgId,
      `${unique('x')}@example.test`,
      adminInvite.owner.roleId('owner'),
    );
    expect(escalate.status).toBe(403);
    expect(escalate.body.code).toBe('role_not_grantable');
    await invite(
      admin.agent,
      orgId,
      `${unique('x')}@example.test`,
      adminInvite.owner.roleId('technician'),
    ).expect(201);

    // A technician has no users.invite.
    const techInvite = await invite(
      owner.agent,
      owner.organizationId,
      `${unique('t')}@example.test`,
      owner.roleId('technician'),
    );
    const tech = await signUp(techInvite.body.email);
    await tech.agent
      .post('/api/v1/invitations/accept')
      .send({ token: await tokenFor(techInvite.body.id) })
      .expect(200);
    const denied = await invite(
      tech.agent,
      owner.organizationId,
      `${unique('y')}@example.test`,
      owner.roleId('technician'),
    );
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('forbidden');

    // A role id from another organization is not one of this team's roles.
    const foreign = await invite(
      owner.agent,
      owner.organizationId,
      `${unique('z')}@example.test`,
      adminInvite.owner.roleId('technician'),
    );
    expect(foreign.status).toBe(422);
  });

  it('[PRD 11.2] another organization cannot see or change an invitation', async () => {
    const { invitationId } = await invited();
    const other = await ownerWithOrg();
    const res = await other.agent
      .post(`/api/v1/invitations/${invitationId}/revoke`)
      .set('X-Organization-Id', other.organizationId)
      .expect(404);
    expect(res.body.code).toBe('invitation_not_found');
    const list = await other.agent
      .get('/api/v1/invitations')
      .set('X-Organization-Id', other.organizationId)
      .expect(200);
    expect(list.body.data).toEqual([]);
  });
});
