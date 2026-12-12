import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

const minutesFromNow = (n: number) => new Date(Date.now() + n * 60_000).toISOString();

describe('[VIS-014] project groups and grouped views', () => {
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

  it('groups projects without copying them and arranges views by status, team, location and group', async () => {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const tara = await owner.addMember('technician', 'Tara Tech');
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Gail', lastName: 'Group' })
        .expect(201)
    ).body;
    const leeds = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '1 Mill Rd', city: 'Leeds', countryCode: 'GB' })
        .expect(201)
    ).body;
    const job = (
      await owner.agent
        .post('/api/v1/jobs')
        .set(h)
        .send({ customerId: customer.id, serviceLocationId: leeds.id, title: 'Block A wiring' })
        .expect(201)
    ).body;
    await owner.agent
      .post(`/api/v1/jobs/${job.id}/visits`)
      .set(h)
      .send({
        startAt: minutesFromNow(60),
        endAt: minutesFromNow(120),
        assigneeIds: [tara.userId],
        override: { reason: 'Test window' },
      })
      .expect(201);
    const blockA = job.project.id as string;
    const blockB = (
      await owner.agent
        .post('/api/v1/projects')
        .set(h)
        .send({ name: 'Block B survey', customerId: customer.id })
        .expect(201)
    ).body;

    // Create, then a duplicate live name is refused.
    const phase = (
      await owner.agent
        .post('/api/v1/project-groups')
        .set(h)
        .send({ name: 'Riverside development', description: 'All blocks' })
        .expect(201)
    ).body;
    expect(phase).toMatchObject({ projectCount: 0, version: 1, archivedAt: null });
    const dup = await owner.agent
      .post('/api/v1/project-groups')
      .set(h)
      .send({ name: 'riverside DEVELOPMENT' })
      .expect(409);
    expect(dup.body.code).toBe('group_name_taken');
    const other = (
      await owner.agent.post('/api/v1/project-groups').set(h).send({ name: 'Warranty' }).expect(201)
    ).body;

    // Both projects join the group; the job keeps its one project.
    let a = (await owner.agent.get(`/api/v1/projects/${blockA}`).set(h).expect(200)).body;
    a = (
      await owner.agent
        .post(`/api/v1/projects/${blockA}/groups`)
        .set(h)
        .send({ groupIds: [phase.id, other.id], version: a.version })
        .expect(200)
    ).body;
    expect(a.groups.map((g: { name: string }) => g.name)).toEqual([
      'Riverside development',
      'Warranty',
    ]);
    const stale = await owner.agent
      .post(`/api/v1/projects/${blockA}/groups`)
      .set(h)
      .send({ groupIds: [], version: a.version - 1 })
      .expect(409);
    expect(stale.body.code).toBe('edit_conflict');
    await owner.agent
      .post(`/api/v1/projects/${blockB.id}/groups`)
      .set(h)
      .send({ groupIds: [phase.id], version: blockB.version })
      .expect(200);

    const listed = await owner.agent.get(`/api/v1/projects?groupId=${phase.id}`).set(h).expect(200);
    expect(listed.body.data.map((p: { id: string }) => p.id).sort()).toEqual(
      [blockA, blockB.id].sort(),
    );
    const { rows: jobProjects } = await sql.query(
      'select count(*)::int as n from work_projects where job_id = $1',
      [job.id],
    );
    expect(jobProjects[0].n).toBe(1);

    const groups = (await owner.agent.get('/api/v1/project-groups').set(h).expect(200)).body.data;
    expect(
      groups.map((g: { name: string; projectCount: number }) => [g.name, g.projectCount]),
    ).toEqual([
      ['Riverside development', 2],
      ['Warranty', 1],
    ]);

    // The technician sees only the assigned project, in lists, counts and views alike.
    const techGroups = (await tara.agent.get('/api/v1/project-groups').set(h).expect(200)).body
      .data;
    expect(techGroups[0].projectCount).toBe(1);
    await tara.agent.post('/api/v1/project-groups').set(h).send({ name: 'Mine' }).expect(403);
    const techView = (await tara.agent.get('/api/v1/project-views?by=group').set(h).expect(200))
      .body;
    expect(
      techView.columns.flatMap((c: { projects: { id: string }[] }) => c.projects.map((p) => p.id)),
    ).toEqual([blockA, blockA]);

    // Views: a project in two groups appears under both; the catch-all column is last.
    const byGroup = (await owner.agent.get('/api/v1/project-views?by=group').set(h).expect(200))
      .body;
    expect(
      byGroup.columns.map((c: { label: string; count: number }) => [c.label, c.count]),
    ).toEqual([
      ['Riverside development', 2],
      ['Warranty', 1],
    ]);
    const byTeam = (await owner.agent.get('/api/v1/project-views?by=team').set(h).expect(200)).body;
    expect(byTeam.columns.map((c: { label: string; count: number }) => [c.label, c.count])).toEqual(
      [
        ['Tara Tech', 1],
        ['No one assigned', 1],
      ],
    );
    const byPlace = (await owner.agent.get('/api/v1/project-views?by=location').set(h).expect(200))
      .body;
    expect(byPlace.columns.map((c: { label: string }) => c.label)).toEqual([
      'Leeds',
      'No location',
    ]);
    await owner.agent
      .patch(`/api/v1/projects/${blockB.id}`)
      .set(h)
      .send({ status: 'completed', version: blockB.version + 1 })
      .expect(200);
    const byStatus = (await owner.agent.get('/api/v1/project-views?by=status').set(h).expect(200))
      .body;
    expect(byStatus.columns.map((c: { key: string; count: number }) => [c.key, c.count])).toEqual([
      ['active', 1],
      ['completed', 1],
    ]);
    expect(byStatus.truncated).toBe(false);

    // Rename; archive hides the group from projects but keeps its members; a new group may take the name.
    const renamed = (
      await owner.agent
        .patch(`/api/v1/project-groups/${other.id}`)
        .set(h)
        .send({ name: 'Warranty work', version: other.version })
        .expect(200)
    ).body;
    const archived = (
      await owner.agent
        .post(`/api/v1/project-groups/${other.id}/archive`)
        .set(h)
        .send({ version: renamed.version })
        .expect(200)
    ).body;
    expect(archived.archivedAt).not.toBeNull();
    a = (await owner.agent.get(`/api/v1/projects/${blockA}`).set(h).expect(200)).body;
    expect(a.groups.map((g: { name: string }) => g.name)).toEqual(['Riverside development']);
    const refused = await owner.agent
      .post(`/api/v1/projects/${blockB.id}/groups`)
      .set(h)
      .send({ groupIds: [phase.id, other.id], version: blockB.version + 2 })
      .expect(409);
    expect(refused.body.code).toBe('group_unavailable');
    // Saving without the archived group does not drop the hidden membership.
    await owner.agent
      .post(`/api/v1/projects/${blockA}/groups`)
      .set(h)
      .send({ groupIds: [phase.id], version: a.version })
      .expect(200);
    await owner.agent
      .post('/api/v1/project-groups')
      .set(h)
      .send({ name: 'Warranty work' })
      .expect(201);
    const clash = await owner.agent
      .post(`/api/v1/project-groups/${other.id}/restore`)
      .set(h)
      .send({ version: archived.version })
      .expect(409);
    expect(clash.body.code).toBe('group_name_taken');
    const archivedList = (
      await owner.agent.get('/api/v1/project-groups?state=archived').set(h).expect(200)
    ).body.data;
    expect(archivedList).toHaveLength(1);
    expect(archivedList[0].projectCount).toBe(1);

    const { rows } = await sql.query<{ action: string }>(
      `select action from audit_events where organization_id = $1
         and (action like 'project_group.%' or action = 'project.groups_changed') order by id`,
      [owner.organizationId],
    );
    expect(rows.map((r) => r.action)).toEqual([
      'project_group.created',
      'project_group.created',
      'project.groups_changed',
      'project.groups_changed',
      'project_group.updated',
      'project_group.archived',
      'project_group.created',
    ]);
  });
});
