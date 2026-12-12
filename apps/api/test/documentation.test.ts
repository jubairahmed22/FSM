import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures, type Agent } from './fixtures.js';
import { createTestApp } from './helpers.js';

const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const png = Buffer.from(PNG_B64, 'base64');
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const minutesFromNow = (n: number) => new Date(Date.now() + n * 60_000).toISOString();

describe('[VIS-027] documentation dashboard', () => {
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

  async function upload(
    agent: Agent,
    h: Record<string, string>,
    projectId: string,
    visitId: string | null = null,
    patch?: string,
  ) {
    const session = await agent
      .post(`/api/v1/projects/${projectId}/media/upload-sessions`)
      .set(h)
      .send({
        fileName: 'site.png',
        contentType: 'image/png',
        sizeBytes: png.length,
        checksumSha256: sha(png),
        visitId,
      })
      .expect(201);
    await fetch(session.body.upload.url, {
      method: 'PUT',
      headers: session.body.upload.headers,
      body: png,
    });
    if (patch)
      await sql.query(`update media_assets set ${patch} where id = $1`, [session.body.media.id]);
    await agent.post(`/api/v1/media/${session.body.media.id}/complete`).set(h).expect(200);
    return session.body.media.id as string;
  }

  it('counts uploads, checklists and visit coverage, and each figure matches its drill-down', async () => {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const tara = await owner.addMember('technician', 'Tara Tech');
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Doc', lastName: 'Umented' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '2 Proof Ln', city: 'Hull', countryCode: 'GB' })
        .expect(201)
    ).body;
    const job = (
      await owner.agent
        .post('/api/v1/jobs')
        .set(h)
        .send({ customerId: customer.id, serviceLocationId: location.id, title: 'Damp survey' })
        .expect(201)
    ).body;
    const book = async () =>
      (
        await owner.agent
          .post(`/api/v1/jobs/${job.id}/visits`)
          .set(h)
          .send({
            startAt: minutesFromNow(60),
            endAt: minutesFromNow(120),
            assigneeIds: [tara.userId],
            override: { reason: 'Test window' },
          })
          .expect(201)
      ).body.visits.at(-1).id as string;
    const visit1 = await book();
    const visit2 = await book();
    const projectA = job.project.id as string;
    const projectB = (
      await owner.agent
        .post('/api/v1/projects')
        .set(h)
        .send({ name: 'Warranty record', customerId: customer.id })
        .expect(201)
    ).body.id as string;

    // Three uploads on A (one tagged to visit 1, one by Tara, one a video), one on B.
    await upload(owner.agent, h, projectA, visit1);
    await upload(owner.agent, h, projectA, null, `uploaded_by_user_id = '${tara.userId}'`);
    await upload(owner.agent, h, projectA, null, `kind = 'video'`);
    await upload(owner.agent, h, projectB);
    await sql.query(
      `update job_visits set status = 'completed', status_changed_at = now() where id = any($1)`,
      [[visit1, visit2]],
    );

    // A submitted checklist on the job.
    let template = (
      await owner.agent
        .post('/api/v1/checklist-templates')
        .set(h)
        .send({ name: 'Damp readings', fields: [{ key: 'ok', type: 'yes_no', label: 'Dry?' }] })
        .expect(201)
    ).body;
    template = (
      await owner.agent
        .post(`/api/v1/checklist-templates/${template.id}/publish`)
        .set(h)
        .send({ version: template.version })
        .expect(200)
    ).body;
    const run = (
      await owner.agent
        .post(`/api/v1/jobs/${job.id}/checklists`)
        .set(h)
        .send({ templateId: template.id })
        .expect(201)
    ).body;
    await owner.agent
      .post(`/api/v1/checklist-runs/${run.id}/submit`)
      .set(h)
      .send({ version: run.version })
      .expect(200);

    const dash = (await owner.agent.get('/api/v1/insights/documentation').set(h).expect(200)).body;
    expect(dash.totals).toEqual({
      photos: 3,
      videos: 1,
      documents: 0,
      projectsDocumented: 2,
      checklistsSubmitted: 1,
      visitsCompleted: 2,
      visitsWithoutMedia: 1,
    });
    expect(dash.byDay).toHaveLength(1);
    expect(dash.byDay[0]).toMatchObject({ photos: 3, videos: 1 });
    expect(
      dash.byUser.map(
        (u: {
          user: { name: string };
          photos: number;
          videos: number;
          checklistsSubmitted: number;
        }) => [u.user.name, u.photos, u.videos, u.checklistsSubmitted],
      ),
    ).toEqual([
      ['Olive Owner', 2, 1, 1],
      ['Tara Tech', 1, 0, 0],
    ]);
    expect(dash.byProject[0]).toMatchObject({ project: { id: projectA }, photos: 2, videos: 1 });

    // Drill-downs reconcile with the figures.
    const feed = (
      await owner.agent
        .get(`/api/v1/media?kind=photo&from=${dash.range.from}&to=${dash.range.to}`)
        .set(h)
        .expect(200)
    ).body.data;
    expect(feed).toHaveLength(dash.totals.photos);
    const lists = (
      await owner.agent.get('/api/v1/insights/documentation/checklists').set(h).expect(200)
    ).body;
    expect(lists.total).toBe(1);
    expect(lists.rows[0]).toMatchObject({
      name: 'Damp readings',
      job: { id: job.id },
      projectId: projectA,
    });
    const without = (
      await owner.agent
        .get('/api/v1/insights/documentation/visits?withoutMedia=true')
        .set(h)
        .expect(200)
    ).body;
    expect(without.rows.map((r: { visitId: string }) => r.visitId)).toEqual([visit2]);
    expect(without.rows[0]).toMatchObject({ assignees: ['Tara Tech'], mediaCount: 0 });
    const all = (await owner.agent.get('/api/v1/insights/documentation/visits').set(h).expect(200))
      .body;
    expect(all.total).toBe(dash.totals.visitsCompleted);

    // Filters: branch drops the standalone project; user and project narrow every figure alike.
    const { rows: branch } = await sql.query<{ branch_id: string }>(
      'select branch_id from jobs where id = $1',
      [job.id],
    );
    const inBranch = (
      await owner.agent
        .get(`/api/v1/insights/documentation?branchId=${branch[0]!.branch_id}`)
        .set(h)
        .expect(200)
    ).body.totals;
    expect(inBranch).toMatchObject({ photos: 2, videos: 1, projectsDocumented: 1 });
    const branchFeed = (
      await owner.agent.get(`/api/v1/media?branchId=${branch[0]!.branch_id}`).set(h).expect(200)
    ).body.data;
    expect(branchFeed).toHaveLength(3);
    const taraOnly = (
      await owner.agent
        .get(`/api/v1/insights/documentation?userId=${tara.userId}`)
        .set(h)
        .expect(200)
    ).body.totals;
    expect(taraOnly).toMatchObject({
      photos: 1,
      videos: 0,
      checklistsSubmitted: 0,
      visitsCompleted: 2,
      visitsWithoutMedia: 1,
    });
    const onB = (
      await owner.agent
        .get(`/api/v1/insights/documentation?projectId=${projectB}`)
        .set(h)
        .expect(200)
    ).body.totals;
    expect(onB).toMatchObject({ photos: 1, checklistsSubmitted: 0, visitsCompleted: 0 });
    const completedOnly = (
      await owner.agent
        .get('/api/v1/insights/documentation?projectStatus=completed')
        .set(h)
        .expect(200)
    ).body.totals;
    expect(completedOnly.photos).toBe(0);

    // A past range is empty; technicians cannot open the dashboard.
    const past = (
      await owner.agent
        .get('/api/v1/insights/documentation?from=2020-01-01&to=2020-01-31')
        .set(h)
        .expect(200)
    ).body;
    expect(past.totals.photos).toBe(0);
    expect(past.range).toEqual({ from: '2020-01-01', to: '2020-01-31' });
    await tara.agent.get('/api/v1/insights/documentation').set(h).expect(403);
  });
});
