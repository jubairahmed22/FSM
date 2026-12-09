import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { ROUTES, type RouteContract } from '@fsm/contracts';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

/**
 * PRD §17.2 scenario 1, generated from the route registry: every route that is not public
 * rejects anonymous callers, and every organization route refuses a signed-in user who names an
 * organization they do not belong to, without revealing that it exists. New routes are covered
 * automatically.
 */
const ZERO_UUID = '00000000-0000-7000-8000-000000000000';
const concretePath = (route: RouteContract) =>
  `/api/v1${route.path.replace(/\{[^}]+\}/g, ZERO_UUID)}`;

const call = (agent: ReturnType<typeof request.agent> | request.Agent, route: RouteContract) =>
  (agent as unknown as Record<string, (url: string) => request.Test>)[route.method]!(
    concretePath(route),
  );

const nonPublic = ROUTES.filter((r) => r.access.kind !== 'public');
const organizationRoutes = ROUTES.filter((r) => r.access.kind === 'organization');

describe('[PRD 17.2 #1][PRD 11.2] tenant escape suite', () => {
  let app: INestApplication;
  let sql: pg.Client;
  const { ownerWithOrg } = fixtures(
    () => app,
    () => sql,
  );
  let victim: Awaited<ReturnType<typeof ownerWithOrg>>;
  let attacker: Awaited<ReturnType<typeof ownerWithOrg>>;

  beforeAll(async () => {
    app = await createTestApp();
    sql = new pg.Client({ connectionString: inject('databaseUrls').migrator });
    await sql.connect();
    victim = await ownerWithOrg();
    attacker = await ownerWithOrg();
  });
  afterAll(async () => {
    await sql.end();
    await app.close();
  });

  it('covers every Sprint 2 organization route', () => {
    expect(organizationRoutes.length).toBeGreaterThanOrEqual(10);
  });

  it.each(nonPublic.map((r) => [`${r.method.toUpperCase()} ${r.path}`, r] as const))(
    '%s rejects anonymous callers with 401',
    async (_, route) => {
      const res = await call(request(app.getHttpServer()) as never, route)
        .set('X-Organization-Id', victim.organizationId)
        .send({});
      expect(res.status).toBe(401);
    },
  );

  it.each(organizationRoutes.map((r) => [`${r.method.toUpperCase()} ${r.path}`, r] as const))(
    '%s refuses another organization’s member with 404',
    async (_, route) => {
      const res = await call(attacker.agent, route)
        .set('X-Organization-Id', victim.organizationId)
        .send({});
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('organization_not_found');
    },
  );

  it.each(organizationRoutes.map((r) => [`${r.method.toUpperCase()} ${r.path}`, r] as const))(
    '%s gives the same answer for an organization that does not exist',
    async (_, route) => {
      const res = await call(attacker.agent, route).set('X-Organization-Id', ZERO_UUID).send({});
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('organization_not_found');
    },
  );
});
