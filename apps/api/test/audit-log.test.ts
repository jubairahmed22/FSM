import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures, unique } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[PLAT-008] audit log viewer', () => {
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

  it('lists the organization’s events newest first with actor names', async () => {
    const owner = await ownerWithOrg('Avery Auditor');
    await owner.agent
      .post('/api/v1/invitations')
      .set('X-Organization-Id', owner.organizationId)
      .send({ email: `${unique('a')}@example.test`, roleId: owner.roleId('finance') })
      .expect(201);
    const res = await owner.agent
      .get('/api/v1/audit-events')
      .set('X-Organization-Id', owner.organizationId)
      .expect(200);
    expect(res.body.data.map((e: { action: string }) => e.action)).toEqual([
      'invitation.created',
      'organization.created',
    ]);
    expect(res.body.data[0]).toMatchObject({
      entityType: 'invitation',
      actor: { type: 'user', userId: owner.userId, name: 'Avery Auditor' },
      requestId: expect.any(String),
    });
    expect(res.body.nextCursor).toBeNull();
  });

  it('pages with a cursor and filters by action prefix and entity', async () => {
    const owner = await ownerWithOrg();
    for (let i = 0; i < 3; i++) {
      await owner.agent
        .post('/api/v1/invitations')
        .set('X-Organization-Id', owner.organizationId)
        .send({ email: `${unique('p')}@example.test`, roleId: owner.roleId('technician') })
        .expect(201);
    }
    const get = (query: string) =>
      owner.agent
        .get(`/api/v1/audit-events?${query}`)
        .set('X-Organization-Id', owner.organizationId)
        .expect(200);

    const first = await get('limit=2');
    expect(first.body.data).toHaveLength(2);
    const second = await get(`limit=2&cursor=${first.body.nextCursor}`);
    expect(second.body.data).toHaveLength(2);
    expect(second.body.nextCursor).toBeNull();
    const ids = [...first.body.data, ...second.body.data].map((e: { id: string }) => e.id);
    expect(new Set(ids).size).toBe(4);

    const invitations = await get('action=invitation');
    expect(invitations.body.data).toHaveLength(3);
    const exact = await get('action=organization.created');
    expect(exact.body.data).toHaveLength(1);
    const byEntity = await get(`entityType=organization&entityId=${owner.organizationId}`);
    expect(byEntity.body.data.map((e: { action: string }) => e.action)).toEqual([
      'organization.created',
    ]);
    // "invitation_" must not match "invitation" via LIKE wildcards.
    const wildcard = await get('action=invitatio_');
    expect(wildcard.body.data).toEqual([]);
  });

  it('[PRD 5.3] requires audit.read and never shows another organization’s events', async () => {
    const a = await ownerWithOrg();
    const b = await ownerWithOrg();
    const dispatcher = await a.addMember('dispatcher');
    await dispatcher.agent
      .get('/api/v1/audit-events')
      .set('X-Organization-Id', a.organizationId)
      .expect(403);
    const res = await b.agent
      .get('/api/v1/audit-events?limit=100')
      .set('X-Organization-Id', b.organizationId)
      .expect(200);
    for (const event of res.body.data as { entityId: string }[]) {
      expect(event.entityId).not.toBe(a.organizationId);
    }
    // A cursor from another organization's page cannot reveal its rows.
    const aPage = await a.agent
      .get('/api/v1/audit-events')
      .set('X-Organization-Id', a.organizationId)
      .expect(200);
    const crossCursor = await b.agent
      .get(`/api/v1/audit-events?cursor=${aPage.body.data[0].id}`)
      .set('X-Organization-Id', b.organizationId)
      .expect(200);
    expect(
      crossCursor.body.data.every((e: { entityId: string }) => e.entityId !== a.organizationId),
    ).toBe(true);
  });
});
