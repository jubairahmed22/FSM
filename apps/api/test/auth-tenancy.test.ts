import { Controller, type INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { defineRoute, ROUTES } from '@fsm/contracts';
import { Contract } from '../src/common/contract.js';
import { Tenant, type TenantContext } from '../src/common/request-auth.js';
import { createTestApp } from './helpers.js';

const ORIGIN = 'http://localhost:3000';
const auditOnly = defineRoute({
  operationId: 'testAuditOnly',
  method: 'get',
  path: '/test/audit-only',
  summary: 'test',
  tags: ['Test'],
  access: { kind: 'organization', permission: 'audit.read' },
  responses: { 200: z.object({ organizationId: z.string() }) },
});

@Controller()
class PermissionProbeController {
  @Contract(auditOnly)
  probe(@Tenant() tenant: TenantContext) {
    return { organizationId: tenant.organizationId };
  }
}

let seq = 0;
const unique = (p: string) => `${p}-${process.pid}-${Date.now()}-${++seq}`;
const PASSWORD = 'correct horse battery staple';

describe('[PLAT-007][ORG-001][PRD 5.3] authentication and tenant context', () => {
  let app: INestApplication;
  let sql: pg.Client;

  const agent = () => request.agent(app.getHttpServer());
  async function signUp(email = `${unique('user')}@example.test`, name = 'Test User') {
    const a = agent();
    const res = await a
      .post('/api/auth/sign-up/email')
      .set('Origin', ORIGIN)
      .send({ email, password: PASSWORD, name });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return { agent: a, email, userId: res.body.user.id as string };
  }
  async function createOrg(a: ReturnType<typeof agent>) {
    const res = await a.post('/api/v1/organizations').send({
      name: 'Acme Heating Ltd',
      displayName: 'Acme Heating',
      slug: unique('acme').toLowerCase(),
      countryCode: 'GB',
      defaultCurrency: 'GBP',
      timezone: 'Europe/London',
      locale: 'en-GB',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.id as string;
  }

  beforeAll(async () => {
    app = await createTestApp({
      extraControllers: [PermissionProbeController],
      routes: [...ROUTES, auditOnly],
    });
    sql = new pg.Client({ connectionString: inject('databaseUrls').migrator });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.end();
    await app.close();
  });

  it('rejects protected routes without a session', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/me').expect(401);
    expect(res.body.code).toBe('unauthenticated');
  });

  it('signs up with an HttpOnly session cookie and returns the user from /me', async () => {
    const email = `${unique('signup')}@example.test`;
    const a = agent();
    const res = await a
      .post('/api/auth/sign-up/email')
      .set('Origin', ORIGIN)
      .send({ email, password: PASSWORD, name: 'Sam Signup' });
    expect(res.status).toBe(200);
    const cookie = ([] as string[])
      .concat(res.headers['set-cookie'] ?? [])
      .find((c) => c.startsWith('fsm.session_token='));
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    const me = await a.get('/api/v1/me').expect(200);
    expect(me.body).toEqual({
      user: { id: res.body.user.id, email, name: 'Sam Signup', emailVerified: false },
      memberships: [],
    });
  });

  it('rejects short passwords', async () => {
    const res = await agent()
      .post('/api/auth/sign-up/email')
      .set('Origin', ORIGIN)
      .send({ email: `${unique('weak')}@example.test`, password: 'short', name: 'Weak' });
    expect(res.status).toBe(400);
  });

  it('creates an organization owned by the caller and lists it in /me', async () => {
    const { agent: a, userId } = await signUp();
    const orgId = await createOrg(a);
    const me = await a.get('/api/v1/me').expect(200);
    expect(me.body.memberships).toEqual([
      expect.objectContaining({
        organizationId: orgId,
        role: expect.objectContaining({ systemKey: 'owner' }),
      }),
    ]);
    const audit = await sql.query(
      `select actor_user_id from audit_events where organization_id = $1 and action = 'organization.created'`,
      [orgId],
    );
    expect(audit.rows).toEqual([{ actor_user_id: userId }]);
  });

  it('returns the current organization with the caller’s role and permissions', async () => {
    const { agent: a } = await signUp();
    const orgId = await createOrg(a);
    const res = await a
      .get('/api/v1/organizations/current')
      .set('X-Organization-Id', orgId)
      .expect(200);
    expect(res.body).toMatchObject({
      id: orgId,
      displayName: 'Acme Heating',
      defaultCurrency: 'GBP',
      timezone: 'Europe/London',
    });
    expect(res.body.membership.role.systemKey).toBe('owner');
    expect(res.body.membership.permissions).toContain('subscription.manage');
  });

  it('requires a well-formed X-Organization-Id on organization routes', async () => {
    const { agent: a } = await signUp();
    for (const header of [undefined, 'not-a-uuid']) {
      const req = a.get('/api/v1/organizations/current');
      if (header) req.set('X-Organization-Id', header);
      const res = await req.expect(400);
      expect(res.body.code).toBe('organization_header_required');
    }
  });

  it('answers 404 alike for another tenant’s organization and a non-existent one', async () => {
    const alice = await signUp();
    const bob = await signUp();
    const aliceOrg = await createOrg(alice.agent);
    const foreign = await bob.agent
      .get('/api/v1/organizations/current')
      .set('X-Organization-Id', aliceOrg)
      .expect(404);
    const missing = await bob.agent
      .get('/api/v1/organizations/current')
      .set('X-Organization-Id', '0193a8f6-7c1e-7000-8000-00000000dead')
      .expect(404);
    expect(foreign.body.code).toBe('organization_not_found');
    expect(missing.body.code).toBe(foreign.body.code);
    expect(JSON.stringify(foreign.body)).not.toContain('Acme');
  });

  it('enforces role permissions server-side (403) and allows permitted roles', async () => {
    const owner = await signUp();
    const orgId = await createOrg(owner.agent);
    await owner.agent.get('/api/v1/test/audit-only').set('X-Organization-Id', orgId).expect(200);

    const tech = await signUp();
    await sql.query(
      `insert into memberships (id, organization_id, user_id, role_id)
       select gen_random_uuid(), $1, $2, id from roles where organization_id = $1 and system_key = 'technician'`,
      [orgId, tech.userId],
    );
    const denied = await tech.agent
      .get('/api/v1/test/audit-only')
      .set('X-Organization-Id', orgId)
      .expect(403);
    expect(denied.body.code).toBe('forbidden');
    // Any active member may read the current organization.
    await tech.agent
      .get('/api/v1/organizations/current')
      .set('X-Organization-Id', orgId)
      .expect(200);
  });

  it('treats a deactivated membership as no membership', async () => {
    const owner = await signUp();
    const orgId = await createOrg(owner.agent);
    await sql.query(
      `update memberships set status = 'deactivated' where organization_id = $1 and user_id = $2`,
      [orgId, owner.userId],
    );
    await owner.agent
      .get('/api/v1/organizations/current')
      .set('X-Organization-Id', orgId)
      .expect(404);
    const me = await owner.agent.get('/api/v1/me').expect(200);
    expect(me.body.memberships).toEqual([]);
  });

  it('locks out a disabled user even with a live session', async () => {
    const user = await signUp();
    await sql.query(`update users set status = 'disabled' where id = $1`, [user.userId]);
    await user.agent.get('/api/v1/me').expect(401);
  });

  it('signs out, invalidating the session, and signs back in', async () => {
    const user = await signUp();
    await user.agent.post('/api/auth/sign-out').set('Origin', ORIGIN).expect(200);
    await user.agent.get('/api/v1/me').expect(401);
    const wrong = await user.agent
      .post('/api/auth/sign-in/email')
      .set('Origin', ORIGIN)
      .send({ email: user.email, password: 'definitely the wrong one' });
    expect(wrong.status).toBe(401);
    await user.agent
      .post('/api/auth/sign-in/email')
      .set('Origin', ORIGIN)
      .send({ email: user.email, password: PASSWORD })
      .expect(200);
    await user.agent.get('/api/v1/me').expect(200);
  });
});
