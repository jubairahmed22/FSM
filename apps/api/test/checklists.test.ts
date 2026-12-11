import { createHash, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures, type Agent } from './fixtures.js';
import { createTestApp } from './helpers.js';

const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const png = Buffer.from(PNG_B64, 'base64');
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();

const SAFETY_FIELDS = [
  { key: 'intro', type: 'instruction', label: 'Isolate the supply before starting' },
  { key: 'isolated', type: 'yes_no', label: 'Supply isolated', required: true },
  { key: 'reading', type: 'number', label: 'Pressure reading' },
  { key: 'photos', type: 'photo', label: 'Photos of the valve', required: true, minPhotos: 1 },
];

describe('[VIS-016][JOB-004][JOB-005][TEC-005] checklists, signatures and completion', () => {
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

  async function setup(jobExtra: Record<string, unknown> = {}) {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const tara = await owner.addMember('technician', 'Tara Tech');
    const dina = await owner.addMember('dispatcher', 'Dina Dispatch');
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Cleo', lastName: 'Check' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '3 List Ln', city: 'York', countryCode: 'GB' })
        .expect(201)
    ).body;
    const job = (
      await owner.agent
        .post('/api/v1/jobs')
        .set(h)
        .send({
          customerId: customer.id,
          serviceLocationId: location.id,
          title: 'Valve swap',
          ...jobExtra,
        })
        .expect(201)
    ).body;
    const booked = await owner.agent
      .post(`/api/v1/jobs/${job.id}/visits`)
      .set(h)
      .send({
        startAt: minutesAgo(30),
        endAt: new Date(Date.now() + 90 * 60_000).toISOString(),
        assigneeIds: [tara.userId],
        override: { reason: 'Test window' },
      })
      .expect(201);
    return { owner, h, tara, dina, job, visit: booked.body.visits[0], projectId: job.project.id };
  }

  async function publishedTemplate(agent: Agent, h: Record<string, string>, name = 'Safety') {
    const t = (
      await agent
        .post('/api/v1/checklist-templates')
        .set(h)
        .send({ name, fields: SAFETY_FIELDS })
        .expect(201)
    ).body;
    return (
      await agent
        .post(`/api/v1/checklist-templates/${t.id}/publish`)
        .set(h)
        .send({ version: t.version })
        .expect(200)
    ).body;
  }

  async function upload(agent: Agent, h: Record<string, string>, projectId: string) {
    const session = await agent
      .post(`/api/v1/projects/${projectId}/media/upload-sessions`)
      .set(h)
      .send({
        fileName: 'valve.png',
        contentType: 'image/png',
        sizeBytes: png.length,
        checksumSha256: sha(png),
      })
      .expect(201);
    const put = await fetch(session.body.upload.url, {
      method: 'PUT',
      headers: session.body.upload.headers,
      body: png,
    });
    expect(put.status).toBe(200);
    await agent.post(`/api/v1/media/${session.body.media.id}/complete`).set(h).expect(200);
    return session.body.media.id as string;
  }

  const op = () => ({ operationId: randomUUID(), occurredAt: new Date().toISOString() });

  it('[VIS-016] drafts, validates and publishes immutable template versions', async () => {
    const { owner, h, tara } = await setup();
    await tara.agent
      .post('/api/v1/checklist-templates')
      .set(h)
      .send({ name: 'Nope', fields: [] })
      .expect(403);
    let t = (
      await owner.agent
        .post('/api/v1/checklist-templates')
        .set(h)
        .send({
          name: 'Boiler service',
          fields: [
            { key: 'flue', type: 'single_select', label: 'Flue type', options: ['Open'] },
            { key: 'flue', type: 'yes_no', label: 'Again' },
          ],
        })
        .expect(201)
    ).body;
    expect(t).toMatchObject({ publishedVersion: null, hasUnpublishedChanges: true, fieldCount: 2 });
    const invalid = await owner.agent
      .post(`/api/v1/checklist-templates/${t.id}/publish`)
      .set(h)
      .send({ version: t.version })
      .expect(422);
    expect(invalid.body.errors.map((e: { path: string }) => e.path)).toEqual([
      'fields.0',
      'fields.1',
    ]);
    t = (
      await owner.agent
        .patch(`/api/v1/checklist-templates/${t.id}`)
        .set(h)
        .send({ fields: SAFETY_FIELDS, version: t.version })
        .expect(200)
    ).body;
    t = (
      await owner.agent
        .post(`/api/v1/checklist-templates/${t.id}/publish`)
        .set(h)
        .send({ version: t.version })
        .expect(200)
    ).body;
    expect(t).toMatchObject({ publishedVersion: 1, hasUnpublishedChanges: false });
    expect(t.versions).toHaveLength(1);
    await owner.agent
      .post(`/api/v1/checklist-templates/${t.id}/publish`)
      .set(h)
      .send({ version: t.version })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('nothing_to_publish'));
    await owner.agent
      .patch(`/api/v1/checklist-templates/${t.id}`)
      .set(h)
      .send({ name: 'Boiler service v2', version: t.version - 1 })
      .expect(409);
    // Published versions cannot be changed even by the database's runtime role.
    const { rows } = await sql.query(
      `select has_table_privilege('fsm_app', 'checklist_template_versions', 'UPDATE') as u`,
    );
    expect(rows[0].u).toBe(false);
    const list = await owner.agent
      .get('/api/v1/checklist-templates?published=true')
      .set(h)
      .expect(200);
    expect(list.body.data.map((x: { name: string }) => x.name)).toEqual(['Boiler service']);
  });

  it('[JOB-005][TEC-003][PRD 17.2] a required checklist blocks the visit until evidence or an audited exception', async () => {
    const s = await setup();
    const tpl = await publishedTemplate(s.owner.agent, s.h);
    const run = (
      await s.owner.agent
        .post(`/api/v1/jobs/${s.job.id}/checklists`)
        .set(s.h)
        .send({ templateId: tpl.id, visitId: s.visit.id })
        .expect(201)
    ).body;
    expect(run).toMatchObject({
      required: true,
      status: 'open',
      template: { number: 1, name: 'Safety' },
      progress: { done: 0, total: 3 },
      missing: ['Supply isolated', 'Photos of the valve'],
    });
    // Editing and republishing the template leaves the run on version 1.
    await s.owner.agent
      .patch(`/api/v1/checklist-templates/${tpl.id}`)
      .set(s.h)
      .send({ fields: SAFETY_FIELDS.slice(0, 2), version: tpl.version })
      .expect(200)
      .then((r) =>
        s.owner.agent
          .post(`/api/v1/checklist-templates/${tpl.id}/publish`)
          .set(s.h)
          .send({ version: r.body.version })
          .expect(200),
      );

    const field = (path: string, body: object) =>
      s.tara.agent.post(`/api/v1/field/visits/${s.visit.id}/${path}`).set(s.h).send(body);
    await field('actions', { ...op(), action: 'arrive' }).expect(200);
    const visitDetail = await s.tara.agent
      .get(`/api/v1/field/visits/${s.visit.id}`)
      .set(s.h)
      .expect(200);
    expect(visitDetail.body.checklists).toHaveLength(1);
    expect(visitDetail.body.checklists[0].fields).toHaveLength(4);

    const blocked = await field('actions', { ...op(), action: 'complete' }).expect(409);
    expect(blocked.body.code).toBe('completion_blocked');
    expect(blocked.body.blockers[0].message).toBe(
      'Checklist "Safety" is not submitted: Supply isolated, Photos of the valve still needed',
    );

    // Answers are replay-safe: the same operation twice records one answer.
    const answer = { ...op(), runId: run.id, fieldKey: 'isolated', value: true };
    await field('checklist-responses', answer).expect(200);
    const again = await field('checklist-responses', answer).expect(200);
    expect(again.body.replayed).toBe(true);
    const audits = await sql.query(
      `select count(*)::int as n from audit_events
       where organization_id = $1 and action = 'checklist.answered'`,
      [s.owner.organizationId],
    );
    expect(audits.rows[0].n).toBe(1);
    await field('checklist-responses', { ...op(), runId: run.id, fieldKey: 'reading', value: 'x' })
      .expect(422)
      .expect((r) => expect(r.body.errors[0].message).toBe('Enter a number'));
    await field('checklist-responses', {
      ...op(),
      runId: run.id,
      fieldKey: 'photos',
      mediaIds: [randomUUID()],
    }).expect(422);

    const incomplete = await field('checklist-submissions', { ...op(), runId: run.id }).expect(409);
    expect(incomplete.body).toMatchObject({
      code: 'checklist_incomplete',
      missing: [{ fieldKey: 'photos', label: 'Photos of the valve' }],
    });

    // The technician cannot waive evidence; the owner can, with a reason.
    await s.tara.agent
      .post(`/api/v1/checklist-runs/${run.id}/exceptions`)
      .set(s.h)
      .send({ fieldKey: 'photos', reason: 'Valve behind panel' })
      .expect(403);
    const excepted = await s.owner.agent
      .post(`/api/v1/checklist-runs/${run.id}/exceptions`)
      .set(s.h)
      .send({ fieldKey: 'photos', reason: 'Valve sealed behind panel; photographed last year' })
      .expect(200);
    expect(excepted.body.missing).toEqual([]);
    expect(
      excepted.body.responses.find((r: { fieldKey: string }) => r.fieldKey === 'photos'),
    ).toMatchObject({
      exceptionReason: expect.stringContaining('sealed'),
      exceptionBy: { id: s.owner.userId },
    });

    const submitted = await field('checklist-submissions', { ...op(), runId: run.id }).expect(200);
    expect(submitted.body.run).toMatchObject({
      status: 'submitted',
      submittedBy: { id: s.tara.userId },
    });
    await field('checklist-responses', { ...op(), runId: run.id, fieldKey: 'reading', value: 2 })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('checklist_closed'));
    await field('actions', { ...op(), action: 'complete' }).expect(200);
    const exceptionAudit = await sql.query(
      `select metadata from audit_events where organization_id = $1 and action = 'checklist.submitted'`,
      [s.owner.organizationId],
    );
    expect(exceptionAudit.rows[0].metadata).toMatchObject({ exceptions: ['photos'] });
  });

  it('[VIS-016] photo evidence must be media of the job’s project; office answers too', async () => {
    const s = await setup();
    const tpl = await publishedTemplate(s.owner.agent, s.h);
    const run = (
      await s.owner.agent
        .post(`/api/v1/jobs/${s.job.id}/checklists`)
        .set(s.h)
        .send({ templateId: tpl.id, visitId: null })
        .expect(201)
    ).body;
    const mediaId = await upload(s.tara.agent, s.h, s.projectId);
    await s.owner.agent
      .post(`/api/v1/checklist-runs/${run.id}/responses`)
      .set(s.h)
      .send({ fieldKey: 'isolated', value: true, mediaIds: [mediaId] })
      .expect(422);
    await s.tara.agent
      .post(`/api/v1/checklist-runs/${run.id}/responses`)
      .set(s.h)
      .send({ fieldKey: 'photos', mediaIds: [mediaId] })
      .expect(200);
    let r = (
      await s.owner.agent
        .post(`/api/v1/checklist-runs/${run.id}/responses`)
        .set(s.h)
        .send({ fieldKey: 'isolated', value: false })
        .expect(200)
    ).body;
    expect(r).toMatchObject({ missing: [], progress: { done: 2, total: 3 } });
    r = (
      await s.owner.agent
        .post(`/api/v1/checklist-runs/${run.id}/submit`)
        .set(s.h)
        .send({ version: r.version })
        .expect(200)
    ).body;
    r = (
      await s.owner.agent
        .post(`/api/v1/checklist-runs/${run.id}/reopen`)
        .set(s.h)
        .send({ reason: 'Wrong reading', version: r.version })
        .expect(200)
    ).body;
    expect(r.status).toBe('open');
    // Another organization sees nothing.
    const other = await ownerWithOrg();
    await other.agent
      .get(`/api/v1/jobs/${s.job.id}/checklists`)
      .set({ 'X-Organization-Id': other.organizationId })
      .expect(404);
    await other.agent
      .post(`/api/v1/checklist-runs/${run.id}/responses`)
      .set({ 'X-Organization-Id': other.organizationId })
      .send({ fieldKey: 'isolated', value: true })
      .expect(404);
  });

  it('[JOB-005][TEC-005] job completion needs its signature and finished visits, or an audited override', async () => {
    const s = await setup({ signatureRequired: true });
    expect(s.job.signatureRequired).toBe(true);
    const tpl = await publishedTemplate(s.owner.agent, s.h);
    await s.owner.agent
      .post(`/api/v1/jobs/${s.job.id}/checklists`)
      .set(s.h)
      .send({ templateId: tpl.id, visitId: null })
      .expect(201);

    let status = (
      await s.owner.agent.get(`/api/v1/jobs/${s.job.id}/completion`).set(s.h).expect(200)
    ).body;
    expect(status.blockers.map((b: { kind: string }) => b.kind)).toEqual([
      'checklist',
      'signature',
      'visits_open',
    ]);
    expect(status).toMatchObject({ canComplete: false, canOverride: false });
    const version = (await s.owner.agent.get(`/api/v1/jobs/${s.job.id}`).set(s.h)).body.version;
    await s.owner.agent
      .post(`/api/v1/jobs/${s.job.id}/complete`)
      .set(s.h)
      .send({ version, override: { reason: 'Customer insisted' } })
      .expect(409)
      .expect((r) =>
        expect(r.body.blockers.map((b: { kind: string }) => b.kind)).toEqual(['visits_open']),
      );

    // The technician finishes the visit and collects the signature, which syncs once.
    const field = (path: string, body: object) =>
      s.tara.agent.post(`/api/v1/field/visits/${s.visit.id}/${path}`).set(s.h).send(body);
    await field('actions', { ...op(), action: 'arrive' }).expect(200);
    await field('actions', { ...op(), action: 'complete' }).expect(200);
    const sign = {
      ...op(),
      signerName: 'Cleo Check',
      signerRole: 'customer',
      purpose: 'Work completed to satisfaction',
      statement: 'I confirm the valve was replaced.',
      imagePng: PNG_B64,
    };
    await field('signatures', { ...sign, operationId: randomUUID(), imagePng: 'aGVsbG8=' }).expect(
      422,
    );
    const first = await field('signatures', sign).expect(200);
    const replay = await field('signatures', sign).expect(200);
    expect(replay.body).toEqual({ signatureId: first.body.signatureId, replayed: true });
    const signed = await s.owner.agent
      .get(`/api/v1/jobs/${s.job.id}/signatures`)
      .set(s.h)
      .expect(200);
    expect(signed.body.data).toHaveLength(1);
    expect(signed.body.data[0]).toMatchObject({
      signerName: 'Cleo Check',
      purpose: 'Work completed to satisfaction',
      imageSha256: sha(png),
      image: `data:image/png;base64,${PNG_B64}`,
      capturedBy: { id: s.tara.userId },
    });
    const { rows } = await sql.query(
      `select has_table_privilege('fsm_app', 'signatures', 'UPDATE') as u,
              has_table_privilege('fsm_app', 'signatures', 'DELETE') as d`,
    );
    expect(rows[0]).toEqual({ u: false, d: false });

    status = (await s.owner.agent.get(`/api/v1/jobs/${s.job.id}/completion`).set(s.h).expect(200))
      .body;
    expect(status).toMatchObject({ canComplete: false, canOverride: true });
    expect(status.blockers).toHaveLength(1);

    // The dispatcher has override-only completion: plain completion is refused.
    const job = (await s.owner.agent.get(`/api/v1/jobs/${s.job.id}`).set(s.h)).body;
    await s.dina.agent
      .post(`/api/v1/jobs/${s.job.id}/complete`)
      .set(s.h)
      .send({ version: job.version })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('completion_blocked'));
    await s.tara.agent
      .post(`/api/v1/jobs/${s.job.id}/complete`)
      .set(s.h)
      .send({ version: job.version, override: { reason: 'x' } })
      .expect(403);
    const done = await s.dina.agent
      .post(`/api/v1/jobs/${s.job.id}/complete`)
      .set(s.h)
      .send({ version: job.version, override: { reason: 'Checklist done on paper' } })
      .expect(200);
    expect(done.body).toMatchObject({ status: 'completed' });
    const audit = await sql.query(
      `select metadata from audit_events
       where organization_id = $1 and action = 'job.completed_with_override'`,
      [s.owner.organizationId],
    );
    expect(audit.rows[0].metadata).toMatchObject({
      reason: 'Checklist done on paper',
      overridden: [
        'Checklist "Safety" is not submitted: Supply isolated, Photos of the valve still needed',
      ],
    });
    await s.owner.agent
      .post(`/api/v1/jobs/${s.job.id}/checklists`)
      .set(s.h)
      .send({ templateId: tpl.id })
      .expect(409);
  });

  it('[JOB-005] completes cleanly when every requirement is met', async () => {
    const s = await setup();
    const field = (path: string, body: object) =>
      s.tara.agent.post(`/api/v1/field/visits/${s.visit.id}/${path}`).set(s.h).send(body);
    await field('actions', { ...op(), action: 'arrive' }).expect(200);
    await field('actions', { ...op(), action: 'complete' }).expect(200);
    const status = (
      await s.owner.agent.get(`/api/v1/jobs/${s.job.id}/completion`).set(s.h).expect(200)
    ).body;
    expect(status).toEqual({ blockers: [], canComplete: true, canOverride: true });
    const job = (await s.owner.agent.get(`/api/v1/jobs/${s.job.id}`).set(s.h)).body;
    await s.owner.agent
      .post(`/api/v1/jobs/${s.job.id}/complete`)
      .set(s.h)
      .send({ version: job.version })
      .expect(200);
    const after = (await s.owner.agent.get(`/api/v1/jobs/${s.job.id}`).set(s.h)).body;
    expect(after).toMatchObject({ status: 'completed', statusReason: null });
  });

  it('[VIS-015] tasks: the office assigns and pins them; assignees can only tick them off', async () => {
    const s = await setup();
    const mediaId = await upload(s.owner.agent, s.h, s.projectId);
    await s.tara.agent
      .post(`/api/v1/projects/${s.projectId}/tasks`)
      .set(s.h)
      .send({ title: 'Nope' })
      .expect(403);
    await s.owner.agent
      .post(`/api/v1/projects/${s.projectId}/tasks`)
      .set(s.h)
      .send({ title: 'Pin without photo', anchor: { x: 0.5, y: 0.5 } })
      .expect(422);
    const task = (
      await s.dina.agent
        .post(`/api/v1/projects/${s.projectId}/tasks`)
        .set(s.h)
        .send({
          title: 'Reseal flange',
          priority: 'high',
          assigneeUserId: s.tara.userId,
          dueAt: new Date(Date.now() + 86_400_000).toISOString(),
          visitId: s.visit.id,
          mediaId,
          anchor: { x: 0.25, y: 0.75 },
        })
        .expect(201)
    ).body;
    expect(task).toMatchObject({
      title: 'Reseal flange',
      assignee: { id: s.tara.userId, name: 'Tara Tech' },
      anchor: { x: 0.25, y: 0.75 },
      job: { id: s.job.id },
      status: 'open',
    });
    const mine = await s.tara.agent.get(`/api/v1/tasks/mine?visitId=${s.visit.id}`).set(s.h);
    expect(mine.body.data.map((t: { id: string }) => t.id)).toEqual([task.id]);
    expect(mine.body.data[0].canEdit).toBe(false);
    await s.tara.agent
      .patch(`/api/v1/tasks/${task.id}`)
      .set(s.h)
      .send({ title: 'Changed', version: task.version })
      .expect(403);
    const done = (
      await s.tara.agent
        .patch(`/api/v1/tasks/${task.id}`)
        .set(s.h)
        .send({ status: 'done', version: task.version })
        .expect(200)
    ).body;
    expect(done).toMatchObject({ status: 'done', completedBy: { id: s.tara.userId } });
    await s.tara.agent
      .patch(`/api/v1/tasks/${task.id}`)
      .set(s.h)
      .send({ status: 'open', version: task.version })
      .expect(409);
    const list = await s.owner.agent.get(`/api/v1/projects/${s.projectId}/tasks`).set(s.h);
    expect(list.body.data).toHaveLength(1);
    const audit = await sql.query(
      `select action from audit_events where organization_id = $1 and action like 'task.%'
       order by id`,
      [s.owner.organizationId],
    );
    expect(audit.rows.map((r) => r.action)).toEqual(['task.created', 'task.completed']);
  });
});
