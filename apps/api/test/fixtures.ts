import type { INestApplication } from '@nestjs/common';
import type pg from 'pg';
import request from 'supertest';
import { expect } from 'vitest';

export const ORIGIN = 'http://localhost:3000';
const PASSWORD = 'correct horse battery staple';
let seq = 0;
export const unique = (p: string) => `${p}-${process.pid}-${Date.now()}-${++seq}`;

export type Agent = ReturnType<typeof request.agent>;

/** Test actors driven through the real HTTP API (sign-up, onboarding, invitations). */
export function fixtures(app: () => INestApplication, sql: () => pg.Client) {
  async function signUp(email = `${unique('user')}@example.test`, name = 'Test User') {
    const agent = request.agent(app().getHttpServer());
    const res = await agent
      .post('/api/auth/sign-up/email')
      .set('Origin', ORIGIN)
      .send({ email, password: PASSWORD, name });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return { agent, email, userId: res.body.user.id as string };
  }

  async function ownerWithOrg(name = 'Olive Owner') {
    const owner = await signUp(undefined, name);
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
    /** Invites a new user with a system role and has them accept; returns their agent. */
    async function addMember(roleKey: string, memberName = `${roleKey} user`) {
      const email = `${unique(roleKey)}@example.test`;
      const invited = await owner.agent
        .post('/api/v1/invitations')
        .set('X-Organization-Id', organizationId)
        .send({ email, roleId: roleId(roleKey) });
      expect(invited.status, JSON.stringify(invited.body)).toBe(201);
      const { rows } = await sql().query<{ url: string }>(
        `select payload->>'acceptUrl' as url from outbox_events
         where aggregate_id = $1 order by id desc limit 1`,
        [invited.body.id],
      );
      const member = await signUp(email, memberName);
      await member.agent
        .post('/api/v1/invitations/accept')
        .send({ token: rows[0]!.url.split('#')[1] })
        .expect(200);
      const members = await owner.agent
        .get('/api/v1/members')
        .set('X-Organization-Id', organizationId)
        .expect(200);
      const membershipId = (members.body.data as { id: string; user: { email: string } }[]).find(
        (m) => m.user.email === email,
      )!.id;
      return { ...member, membershipId };
    }
    return { ...owner, organizationId, roleId, addMember };
  }

  return { signUp, ownerWithOrg };
}
