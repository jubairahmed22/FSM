import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures, type Agent } from './fixtures.js';
import { createTestApp } from './helpers.js';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

describe('[VIS-001][VIS-005][VIS-011][VIS-034] work projects and media (PRD v1.1 Appendix C)', () => {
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
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Mia', lastName: 'Media' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '3 Photo Lane', city: 'York', countryCode: 'GB' })
        .expect(201)
    ).body;
    const job = (
      await owner.agent
        .post('/api/v1/jobs')
        .set(h)
        .send({ customerId: customer.id, serviceLocationId: location.id, title: 'Roof repair' })
        .expect(201)
    ).body;
    return { owner, h, customer, location, job, projectId: job.project.id as string };
  }

  /** Starts an upload session, PUTs the bytes and confirms it. */
  async function upload(
    agent: Agent,
    h: Record<string, string>,
    projectId: string,
    bytes: Buffer,
    extra: Record<string, unknown> = {},
    contentType = 'image/png',
  ) {
    const session = await agent
      .post(`/api/v1/projects/${projectId}/media/upload-sessions`)
      .set(h)
      .send({
        fileName: 'photo.png',
        contentType,
        sizeBytes: bytes.length,
        checksumSha256: sha(bytes),
        ...extra,
      });
    expect(session.status, JSON.stringify(session.body)).toBe(201);
    const put = await fetch(session.body.upload.url, {
      method: 'PUT',
      headers: session.body.upload.headers,
      body: bytes,
    });
    expect(put.status).toBe(200);
    const done = await agent.post(`/api/v1/media/${session.body.media.id}/complete`).set(h);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    return done.body;
  }

  it('gives every job one primary project and allows standalone projects (C.1)', async () => {
    const s = await setup();
    expect(s.job.project).toEqual({ id: expect.any(String), mediaCount: 0 });
    const project = (
      await s.owner.agent.get(`/api/v1/projects/${s.projectId}`).set(s.h).expect(200)
    ).body;
    expect(project).toMatchObject({
      name: `${s.job.number} · Roof repair`,
      customer: { id: s.customer.id },
      serviceLocation: { id: s.location.id },
      job: { id: s.job.id, number: s.job.number, status: 'ready' },
      timezone: 'Europe/London',
      counts: { photo: 0, video: 0, document: 0 },
    });
    // A second job gets its own project; the unique index forbids a second project per job.
    await expect(
      sql.query(
        `insert into work_projects (organization_id, id, name, customer_id, job_id, timezone)
         values ($1, gen_random_uuid(), 'dup', $2, $3, 'UTC')`,
        [s.owner.organizationId, s.customer.id, s.job.id],
      ),
    ).rejects.toMatchObject({ code: '23505' });

    const standalone = await s.owner.agent
      .post('/api/v1/projects')
      .set(s.h)
      .send({ name: 'Warranty inspection', customerId: s.customer.id });
    expect(standalone.status, JSON.stringify(standalone.body)).toBe(201);
    expect(standalone.body).toMatchObject({ job: null, serviceLocation: null });

    const list = (await s.owner.agent.get('/api/v1/projects').set(s.h).expect(200)).body.data;
    expect(list.map((p: { name: string }) => p.name)).toEqual([
      'Warranty inspection',
      `${s.job.number} · Roof repair`,
    ]);
    const byJob = (
      await s.owner.agent.get(`/api/v1/projects?jobId=${s.job.id}`).set(s.h).expect(200)
    ).body.data;
    expect(byJob).toHaveLength(1);

    // Archive and restore with version checks.
    const archived = await s.owner.agent
      .post(`/api/v1/projects/${standalone.body.id}/archive`)
      .set(s.h)
      .send({ version: 1 })
      .expect(200);
    expect(archived.body.archivedAt).not.toBeNull();
    await s.owner.agent
      .post(`/api/v1/projects/${standalone.body.id}/restore`)
      .set(s.h)
      .send({ version: 1 })
      .expect(409);
    expect(
      (await s.owner.agent.get('/api/v1/projects?state=archived').set(s.h).expect(200)).body.data,
    ).toHaveLength(1);
  });

  it('uploads through a signed URL, verifies the bytes and keeps metadata apart (VIS-001/003/005)', async () => {
    const s = await setup();
    const visit = (
      await s.owner.agent.post(`/api/v1/jobs/${s.job.id}/visits`).set(s.h).send({}).expect(201)
    ).body.visits[0];
    const media = await upload(s.owner.agent, s.h, s.projectId, png, {
      visitId: visit.id,
      category: 'before',
      caption: 'North slope',
      capturedAt: '2026-12-01T09:15:00.000Z',
      capturedTzOffsetMinutes: 0,
      location: { latitude: 53.959, longitude: -1.0815, accuracyM: 8, source: 'device' },
      device: 'Test phone',
    });
    expect(media).toMatchObject({
      kind: 'photo',
      status: 'processing',
      category: 'before',
      caption: 'North slope',
      visitId: visit.id,
      job: { id: s.job.id, number: s.job.number },
      contentType: 'image/png',
      sizeBytes: png.length,
      checksumSha256: sha(png),
      capturedAt: '2026-12-01T09:15:00.000Z',
      location: { latitude: 53.959, longitude: -1.0815, accuracyM: 8, source: 'device' },
      device: 'Test phone',
      canEdit: true,
      urls: { thumbnail: null, preview: null },
    });
    expect(media.uploadedAt).not.toBeNull();
    // The original can be fetched with its signed URL and is byte-identical.
    const original = await fetch(media.urls.original);
    expect(Buffer.from(await original.arrayBuffer()).equals(png)).toBe(true);
    // Confirming twice is harmless; the worker is told once.
    await s.owner.agent.post(`/api/v1/media/${media.id}/complete`).set(s.h).expect(200);
    const events = await sql.query(
      `select count(*)::int as n from outbox_events where event_type = 'media.uploaded' and aggregate_id = $1`,
      [media.id],
    );
    expect(events.rows[0].n).toBe(1);

    const list = (
      await s.owner.agent.get(`/api/v1/projects/${s.projectId}/media`).set(s.h).expect(200)
    ).body;
    expect(list.data.map((m: { id: string }) => m.id)).toEqual([media.id]);
    expect(
      (await s.owner.agent.get(`/api/v1/projects/${s.projectId}/media?category=after`).set(s.h))
        .body.data,
    ).toEqual([]);
    expect(
      (await s.owner.agent.get(`/api/v1/jobs/${s.job.id}`).set(s.h).expect(200)).body.project
        .mediaCount,
    ).toBe(1);

    // The original is immutable once confirmed.
    await expect(
      sql.query(`update media_assets set size_bytes = 1 where id = $1`, [media.id]),
    ).rejects.toThrow(/immutable/);
  });

  it('rejects disguised, missing, oversized and duplicate uploads without losing track of them', async () => {
    const s = await setup();
    const start = (body: Record<string, unknown>) =>
      s.owner.agent
        .post(`/api/v1/projects/${s.projectId}/media/upload-sessions`)
        .set(s.h)
        .send({ fileName: 'x', sizeBytes: 10, checksumSha256: 'a'.repeat(64), ...body });

    expect((await start({ contentType: 'text/html' })).status).toBe(422);
    const big = await start({ contentType: 'image/jpeg', sizeBytes: 41 * 1024 * 1024 });
    expect(big.status).toBe(422);
    expect(big.body.errors[0]).toMatchObject({ path: 'body.sizeBytes', code: 'too_large' });
    expect((await start({ contentType: 'image/png', visitId: crypto.randomUUID() })).status).toBe(
      422,
    );

    // Nothing uploaded yet.
    const pending = await start({ contentType: 'image/png' });
    expect(pending.status).toBe(201);
    const missing = await s.owner.agent
      .post(`/api/v1/media/${pending.body.media.id}/complete`)
      .set(s.h);
    expect(missing.status).toBe(409);
    expect(missing.body.code).toBe('upload_missing');
    // Unconfirmed uploads do not appear in the library.
    expect(
      (await s.owner.agent.get(`/api/v1/projects/${s.projectId}/media`).set(s.h)).body.data,
    ).toEqual([]);

    // HTML dressed up as a PNG: stored bytes decide.
    const html = Buffer.from('<html><script>alert(1)</script></html>');
    const fake = await upload(s.owner.agent, s.h, s.projectId, html);
    expect(fake).toMatchObject({
      status: 'failed',
      failureReason: 'unsupported_content',
      urls: { original: null },
    });
    const listed = (await s.owner.agent.get(`/api/v1/projects/${s.projectId}/media`).set(s.h)).body
      .data;
    expect(listed.map((m: { status: string }) => m.status)).toEqual(['failed']);

    // An offline retry with the same client id returns the same asset.
    const id = crypto.randomUUID();
    const first = await start({
      id,
      contentType: 'image/png',
      sizeBytes: png.length,
      checksumSha256: sha(png),
    });
    expect(first.status).toBe(201);
    const again = await start({
      id,
      contentType: 'image/png',
      sizeBytes: png.length,
      checksumSha256: sha(png),
    });
    expect(again.status).toBe(201);
    expect(again.body.media.id).toBe(id);
    expect(again.body.upload).not.toBeNull();
    const clash = await start({ id, contentType: 'image/png', sizeBytes: png.length });
    expect(clash.status).toBe(409);
    expect(clash.body.code).toBe('media_id_conflict');
  });

  it('[VIS-006] edits, moves and archives with permissions and a project feed (VIS-001/011/034)', async () => {
    const s = await setup();
    const dispatcher = await s.owner.addMember('dispatcher', 'Dee Dispatch');
    const finance = await s.owner.addMember('finance', 'Fin Ance');
    const media = await upload(finance.agent, s.h, s.projectId, png);

    // Finance can edit its own upload; the dispatcher edits anyone's (media.manage).
    await finance.agent
      .patch(`/api/v1/media/${media.id}`)
      .set(s.h)
      .send({ caption: 'Gutter', version: 1 })
      .expect(200);
    await dispatcher.agent
      .patch(`/api/v1/media/${media.id}`)
      .set(s.h)
      .send({ caption: 'Old', version: 1 })
      .expect(409);
    const edited = await dispatcher.agent
      .patch(`/api/v1/media/${media.id}`)
      .set(s.h)
      .send({ category: 'issue', version: 2 })
      .expect(200);
    expect(edited.body).toMatchObject({ caption: 'Gutter', category: 'issue', version: 3 });

    // Moving to another project is audited on both feeds.
    const other = (
      await s.owner.agent
        .post('/api/v1/projects')
        .set(s.h)
        .send({ name: 'Site record', customerId: s.customer.id })
        .expect(201)
    ).body;
    await finance.agent
      .post(`/api/v1/media/${media.id}/move`)
      .set(s.h)
      .send({ projectId: other.id, reason: 'Wrong job', version: 3 })
      .expect(403);
    const moved = await dispatcher.agent
      .post(`/api/v1/media/${media.id}/move`)
      .set(s.h)
      .send({ projectId: other.id, reason: 'Wrong job', version: 3 })
      .expect(200);
    expect(moved.body).toMatchObject({ projectId: other.id, job: null, visitId: null });
    const feed = async (projectId: string) =>
      (
        await s.owner.agent.get(`/api/v1/projects/${projectId}/activity`).set(s.h).expect(200)
      ).body.data.map((e: { body: string }) => e.body);
    expect(await feed(s.projectId)).toEqual([
      'media.moved',
      'media.updated',
      'media.updated',
      'media.uploaded',
      'job.created',
    ]);
    expect((await feed(other.id))[0]).toBe('media.moved');

    // Archiving needs media.delete: dispatchers have no default permission (C.9).
    await dispatcher.agent
      .post(`/api/v1/media/${media.id}/archive`)
      .set(s.h)
      .send({ reason: 'Duplicate', version: 4 })
      .expect(403);
    const gone = await s.owner.agent
      .post(`/api/v1/media/${media.id}/archive`)
      .set(s.h)
      .send({ reason: 'Duplicate', version: 4 })
      .expect(200);
    expect(gone.body.archivedAt).not.toBeNull();
    expect(
      (await s.owner.agent.get(`/api/v1/projects/${other.id}/media`).set(s.h)).body.data,
    ).toEqual([]);
    expect(
      (await s.owner.agent.get(`/api/v1/projects/${other.id}/media?archived=true`).set(s.h)).body
        .data,
    ).toHaveLength(1);
    // The original is retained.
    const row = await sql.query(`select status from media_assets where id = $1`, [media.id]);
    expect(row.rows[0].status).toBe('processing');
  });

  it('[VIS-034] hides archived items from all but restorers and audits restores, downloads and history', async () => {
    const s = await setup();
    const dispatcher = await s.owner.addMember('dispatcher', 'Dee Dispatch');
    const media = await upload(s.owner.agent, s.h, s.projectId, png);
    await s.owner.agent
      .post(`/api/v1/projects/${s.projectId}/comments`)
      .set(s.h)
      .send({ body: 'Check the flashing', mediaId: media.id })
      .expect(201);

    // Saving the original is audited, and the link asks the browser to save the file.
    const download = (
      await dispatcher.agent.post(`/api/v1/media/${media.id}/download`).set(s.h).expect(200)
    ).body;
    expect(download).toMatchObject({ fileName: 'photo.png', url: expect.any(String) });
    expect(Date.parse(download.expiresAt)).toBeGreaterThan(Date.now());
    // S3, R2 and MinIO apply the signed response-content-disposition; the local store ignores it.
    expect(new URL(download.url).searchParams.get('response-content-disposition')).toBe(
      `attachment; filename="photo.png"; filename*=UTF-8''photo.png`,
    );
    const file = await fetch(download.url);
    expect(file.status).toBe(200);
    expect(Buffer.from(await file.arrayBuffer()).equals(png)).toBe(true);

    // Archived: only people who can restore it still see it.
    const archived = (
      await s.owner.agent
        .post(`/api/v1/media/${media.id}/archive`)
        .set(s.h)
        .send({ reason: 'Blurry', version: media.version })
        .expect(200)
    ).body;
    await dispatcher.agent.get(`/api/v1/media/${media.id}`).set(s.h).expect(404);
    await dispatcher.agent.post(`/api/v1/media/${media.id}/download`).set(s.h).expect(404);
    await dispatcher.agent.get(`/api/v1/media/${media.id}/history`).set(s.h).expect(404);
    await dispatcher.agent
      .get(`/api/v1/projects/${s.projectId}/media?archived=true`)
      .set(s.h)
      .expect(403);
    const listed = (
      await s.owner.agent
        .get(`/api/v1/projects/${s.projectId}/media?archived=true`)
        .set(s.h)
        .expect(200)
    ).body.data;
    expect(listed.map((m: { id: string }) => m.id)).toEqual([media.id]);
    // Archived items are read-only until restored.
    const edit = await s.owner.agent
      .patch(`/api/v1/media/${media.id}`)
      .set(s.h)
      .send({ caption: 'Too late', version: archived.version });
    expect(edit.status).toBe(409);
    expect(edit.body.code).toBe('media_archived');

    // Restoring needs media.delete and the current version.
    await dispatcher.agent
      .post(`/api/v1/media/${media.id}/restore`)
      .set(s.h)
      .send({ version: archived.version })
      .expect(403);
    const stale = await s.owner.agent
      .post(`/api/v1/media/${media.id}/restore`)
      .set(s.h)
      .send({ version: archived.version - 1 });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('edit_conflict');
    const restored = (
      await s.owner.agent
        .post(`/api/v1/media/${media.id}/restore`)
        .set(s.h)
        .send({ version: archived.version })
        .expect(200)
    ).body;
    expect(restored).toMatchObject({ archivedAt: null, version: archived.version + 1 });
    const again = await s.owner.agent
      .post(`/api/v1/media/${media.id}/restore`)
      .set(s.h)
      .send({ version: restored.version });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('not_archived');
    await dispatcher.agent.get(`/api/v1/media/${media.id}`).set(s.h).expect(200);

    // The item's history: who did what, newest first, with comments on it.
    const history = (
      await dispatcher.agent.get(`/api/v1/media/${media.id}/history`).set(s.h).expect(200)
    ).body.data as { body: string; actor: { name: string }; metadata: Record<string, unknown> }[];
    expect(history.map((e) => e.body)).toEqual([
      'media.restored',
      'media.archived',
      'media.downloaded',
      'comment.created',
      'media.uploaded',
    ]);
    expect(history[1]!.metadata).toMatchObject({ reason: 'Blurry' });
    expect(history[2]!.actor.name).toBe('Dee Dispatch');
    // Downloads and restores also show in the project feed and the audit log.
    const feed = (
      await s.owner.agent.get(`/api/v1/projects/${s.projectId}/activity`).set(s.h).expect(200)
    ).body.data.map((e: { body: string }) => e.body);
    expect(feed).toEqual(expect.arrayContaining(['media.downloaded', 'media.restored']));
    const audit = await sql.query(
      `select action, actor_user_id from audit_events
        where organization_id = $1 and entity_id = $2 and action = 'media.downloaded'`,
      [s.owner.organizationId, media.id],
    );
    expect(audit.rows).toEqual([{ action: 'media.downloaded', actor_user_id: dispatcher.userId }]);

    // Another organization learns nothing.
    const stranger = await ownerWithOrg('Sly Stranger');
    const sh = { 'X-Organization-Id': stranger.organizationId };
    await stranger.agent.get(`/api/v1/media/${media.id}/history`).set(sh).expect(404);
    await stranger.agent.post(`/api/v1/media/${media.id}/download`).set(sh).expect(404);
    await stranger.agent
      .post(`/api/v1/media/${media.id}/restore`)
      .set(sh)
      .send({ version: restored.version })
      .expect(404);
  });

  it('shows technicians only the projects of jobs they are assigned to (C.9)', async () => {
    const s = await setup();
    const tech = await s.owner.addMember('technician', 'Tara Tech');
    const readOnly = await s.owner.addMember('read_only', 'Rita Reader');
    const media = await upload(s.owner.agent, s.h, s.projectId, png);

    await tech.agent.get(`/api/v1/projects/${s.projectId}`).set(s.h).expect(404);
    await tech.agent.get(`/api/v1/media/${media.id}`).set(s.h).expect(404);
    expect((await tech.agent.get('/api/v1/projects').set(s.h).expect(200)).body.data).toEqual([]);

    const job = (
      await s.owner.agent
        .post(`/api/v1/jobs/${s.job.id}/visits`)
        .set(s.h)
        .send({ assigneeIds: [tech.userId] })
        .expect(201)
    ).body;
    await tech.agent.get(`/api/v1/projects/${s.projectId}`).set(s.h).expect(200);
    const own = await upload(tech.agent, s.h, s.projectId, png, { visitId: job.visits[0].id });
    expect(own.canEdit).toBe(true);
    const theirs = (await tech.agent.get(`/api/v1/media/${media.id}`).set(s.h).expect(200)).body;
    expect(theirs.canEdit).toBe(false);
    await tech.agent
      .patch(`/api/v1/media/${media.id}`)
      .set(s.h)
      .send({ caption: 'mine now', version: 1 })
      .expect(403);
    // Technicians cannot create projects.
    await tech.agent
      .post('/api/v1/projects')
      .set(s.h)
      .send({ name: 'x', customerId: s.customer.id })
      .expect(403);

    // Read-only managers see everything and upload nothing.
    await readOnly.agent.get(`/api/v1/projects/${s.projectId}/media`).set(s.h).expect(200);
    await readOnly.agent
      .post(`/api/v1/projects/${s.projectId}/media/upload-sessions`)
      .set(s.h)
      .send({
        fileName: 'x',
        contentType: 'image/png',
        sizeBytes: 1,
        checksumSha256: 'a'.repeat(64),
      })
      .expect(403);
  });

  it('[C.16] keeps projects and media inside their organization', async () => {
    const s = await setup();
    const media = await upload(s.owner.agent, s.h, s.projectId, png);
    const other = await ownerWithOrg();
    const oh = { 'X-Organization-Id': other.organizationId };
    await other.agent.get(`/api/v1/projects/${s.projectId}`).set(oh).expect(404);
    await other.agent.get(`/api/v1/media/${media.id}`).set(oh).expect(404);
    await other.agent.get(`/api/v1/projects/${s.projectId}/media`).set(oh).expect(404);
    await other.agent.post(`/api/v1/media/${media.id}/complete`).set(oh).expect(404);
    await other.agent
      .post(`/api/v1/projects/${s.projectId}/media/upload-sessions`)
      .set(oh)
      .send({
        fileName: 'x',
        contentType: 'image/png',
        sizeBytes: 1,
        checksumSha256: 'a'.repeat(64),
      })
      .expect(404);
    // Their own project cannot receive this organization's media.
    const theirs = (
      await other.agent
        .post('/api/v1/customers')
        .set(oh)
        .send({ customerType: 'individual', firstName: 'Oz' })
        .expect(201)
    ).body;
    const theirProject = (
      await other.agent
        .post('/api/v1/projects')
        .set(oh)
        .send({ name: 'Theirs', customerId: theirs.id })
        .expect(201)
    ).body;
    await s.owner.agent
      .post(`/api/v1/media/${media.id}/move`)
      .set(s.h)
      .send({ projectId: theirProject.id, reason: 'x', version: 1 })
      .expect(422);
    expect((await other.agent.get('/api/v1/projects').set(oh)).body.data).toHaveLength(1);

    const appDb = new pg.Client({ connectionString: inject('databaseUrls').app });
    await appDb.connect();
    try {
      // Without tenant context the runtime role sees nothing and may never delete evidence.
      expect((await appDb.query('select id from media_assets')).rows).toEqual([]);
      await expect(appDb.query('delete from media_assets')).rejects.toMatchObject({
        code: '42501',
      });
      await expect(appDb.query('delete from work_projects')).rejects.toMatchObject({
        code: '42501',
      });
    } finally {
      await appDb.end();
    }
  });

  it('[VIS-006][VIS-012][VIS-033] tags media, labels projects and searches captions, names and tags', async () => {
    const s = await setup();
    const finance = await s.owner.addMember('finance', 'Fin Ance');
    const a = await upload(s.owner.agent, s.h, s.projectId, png, {
      fileName: 'north-slope.png',
      caption: 'Cracked ridge tile',
    });
    const b = await upload(
      s.owner.agent,
      s.h,
      s.projectId,
      Buffer.concat([png, Buffer.from([0])]),
      {
        fileName: 'gutter.png',
      },
    );

    const tagged = await s.owner.agent
      .post(`/api/v1/media/${a.id}/tags`)
      .set(s.h)
      .send({ add: ['Roof', 'Insurance', 'roof'] });
    expect(tagged.status, JSON.stringify(tagged.body)).toBe(200);
    expect(tagged.body.tags.map((t: { name: string }) => t.name)).toEqual(['Insurance', 'Roof']);
    // Tags match case-insensitively and are shared across the organization.
    const tb = await s.owner.agent
      .post(`/api/v1/media/${b.id}/tags`)
      .set(s.h)
      .send({ add: ['ROOF'] })
      .expect(200);
    expect(tb.body.tags).toEqual([{ id: tagged.body.tags[1].id, name: 'Roof' }]);
    // Finance may tag only its own uploads.
    await finance.agent
      .post(`/api/v1/media/${a.id}/tags`)
      .set(s.h)
      .send({ add: ['Mine'] })
      .expect(403);

    const tags = (await s.owner.agent.get('/api/v1/media-tags').set(s.h).expect(200)).body.data;
    expect(tags).toEqual([
      { id: expect.any(String), name: 'Insurance', count: 1 },
      { id: expect.any(String), name: 'Roof', count: 2 },
    ]);

    const search = async (query: string) =>
      (
        await s.owner.agent
          .get(`/api/v1/projects/${s.projectId}/media?${query}`)
          .set(s.h)
          .expect(200)
      ).body.data.map((m: { originalFilename: string }) => m.originalFilename);
    expect(await search('q=crack')).toEqual(['north-slope.png']);
    // [VIS-006] Captions are editable, and search follows the edit.
    const current = (await s.owner.agent.get(`/api/v1/media/${b.id}`).set(s.h).expect(200)).body;
    await s.owner.agent
      .patch(`/api/v1/media/${b.id}`)
      .set(s.h)
      .send({ caption: 'Blocked downpipe', version: current.version })
      .expect(200);
    expect(await search('q=downpipe')).toEqual(['gutter.png']);
    expect(await search('q=gutt')).toEqual(['gutter.png']);
    expect(await search('q=insur')).toEqual(['north-slope.png']);
    expect(await search('q=roof%20ridge')).toEqual(['north-slope.png']);
    expect(await search(`tagId=${tagged.body.tags[1].id}`)).toEqual([
      'gutter.png',
      'north-slope.png',
    ]);
    expect(await search('q=%27%3A*%26')).toEqual(['gutter.png', 'north-slope.png']);

    // Removing a tag is audited with names.
    const untagged = await s.owner.agent
      .post(`/api/v1/media/${a.id}/tags`)
      .set(s.h)
      .send({ remove: [tagged.body.tags[0].id] })
      .expect(200);
    expect(untagged.body.tags.map((t: { name: string }) => t.name)).toEqual(['Roof']);
    const feed = (await s.owner.agent.get(`/api/v1/projects/${s.projectId}/activity`).set(s.h)).body
      .data;
    expect(feed[0]).toMatchObject({
      body: 'media.tagged',
      metadata: { added: [], removed: ['Insurance'], fileName: 'north-slope.png' },
    });

    // Project labels: a full set on update, a filter on the list.
    const project = (await s.owner.agent.get(`/api/v1/projects/${s.projectId}`).set(s.h)).body;
    const labelled = await s.owner.agent
      .patch(`/api/v1/projects/${s.projectId}`)
      .set(s.h)
      .send({ labels: ['Warranty', 'Insurance claim'], version: project.version })
      .expect(200);
    expect(labelled.body.labels).toEqual(['Insurance claim', 'Warranty']);
    await s.owner.agent
      .patch(`/api/v1/projects/${s.projectId}`)
      .set(s.h)
      .send({ labels: ['warranty'], version: labelled.body.version })
      .expect(200);
    const byLabel = (
      await s.owner.agent.get('/api/v1/projects?label=WARRANTY').set(s.h).expect(200)
    ).body.data;
    expect(byLabel.map((p: { id: string; labels: string[] }) => [p.id, p.labels])).toEqual([
      [s.projectId, ['Warranty']],
    ]);
    expect(
      (await s.owner.agent.get('/api/v1/projects?label=Insurance%20claim').set(s.h)).body.data,
    ).toEqual([]);
    expect((await s.owner.agent.get('/api/v1/project-labels').set(s.h)).body.data).toEqual([
      { id: expect.any(String), name: 'Warranty', count: 1 },
    ]);
    await finance.agent
      .patch(`/api/v1/projects/${s.projectId}`)
      .set(s.h)
      .send({ labels: [], version: labelled.body.version + 1 })
      .expect(403);
  });

  it('[VIS-018] comments on projects and photos, anchored to a point, and withdraws them', async () => {
    const s = await setup();
    const tech = await s.owner.addMember('technician', 'Tara Tech');
    const readOnly = await s.owner.addMember('read_only', 'Rita Reader');
    const media = await upload(s.owner.agent, s.h, s.projectId, png, { fileName: 'tile.png' });

    const general = await s.owner.agent
      .post(`/api/v1/projects/${s.projectId}/comments`)
      .set(s.h)
      .send({ body: 'Customer asked for extra photos of the ridge.' });
    expect(general.status, JSON.stringify(general.body)).toBe(201);
    expect(general.body).toMatchObject({ mediaId: null, anchor: null, canWithdraw: true });

    const pinned = await s.owner.agent
      .post(`/api/v1/projects/${s.projectId}/comments`)
      .set(s.h)
      .send({ body: 'Crack starts here', mediaId: media.id, anchor: { x: 0.25, y: 0.5 } })
      .expect(201);
    expect(pinned.body.anchor).toEqual({ x: 0.25, y: 0.5 });
    await s.owner.agent
      .post(`/api/v1/projects/${s.projectId}/comments`)
      .set(s.h)
      .send({ body: 'No photo', anchor: { x: 0.1, y: 0.1 } })
      .expect(422);
    await s.owner.agent
      .post(`/api/v1/projects/${s.projectId}/comments`)
      .set(s.h)
      .send({ body: '   ' })
      .expect(422);

    // Read-only members read but cannot comment; unassigned technicians cannot see the project.
    await readOnly.agent
      .post(`/api/v1/projects/${s.projectId}/comments`)
      .set(s.h)
      .send({ body: 'Hello' })
      .expect(403);
    expect(
      (await readOnly.agent.get(`/api/v1/projects/${s.projectId}/comments`).set(s.h).expect(200))
        .body.data,
    ).toHaveLength(2);
    await tech.agent.get(`/api/v1/projects/${s.projectId}/comments`).set(s.h).expect(404);
    await tech.agent.post(`/api/v1/comments/${pinned.body.id}/withdraw`).set(s.h).expect(404);

    const onPhoto = (
      await s.owner.agent
        .get(`/api/v1/projects/${s.projectId}/comments?mediaId=${media.id}`)
        .set(s.h)
        .expect(200)
    ).body.data;
    expect(onPhoto.map((c: { body: string }) => c.body)).toEqual(['Crack starts here']);
    expect((await s.owner.agent.get(`/api/v1/media/${media.id}`).set(s.h)).body.commentCount).toBe(
      1,
    );

    // Withdrawing keeps the thread's place and clears the body.
    const withdrawn = await s.owner.agent
      .post(`/api/v1/comments/${pinned.body.id}/withdraw`)
      .set(s.h)
      .expect(200);
    expect(withdrawn.body).toMatchObject({ body: '', canWithdraw: false });
    expect(withdrawn.body.withdrawnAt).not.toBeNull();
    expect((await s.owner.agent.get(`/api/v1/media/${media.id}`).set(s.h)).body.commentCount).toBe(
      0,
    );
    const feed = (
      await s.owner.agent.get(`/api/v1/projects/${s.projectId}/activity`).set(s.h)
    ).body.data.map((e: { body: string }) => e.body);
    expect(feed.slice(0, 3)).toEqual(['comment.withdrawn', 'comment.created', 'comment.created']);
    // The application role cannot delete comments.
    const appDb = new pg.Client({ connectionString: inject('databaseUrls').app });
    await appDb.connect();
    try {
      await expect(
        appDb.query(`delete from project_comments where id = $1`, [general.body.id]),
      ).rejects.toMatchObject({ code: '42501' });
    } finally {
      await appDb.end();
    }
    const other = await ownerWithOrg();
    await other.agent
      .post(`/api/v1/projects/${s.projectId}/comments`)
      .set({ 'X-Organization-Id': other.organizationId })
      .send({ body: 'x' })
      .expect(404);
  });

  it('[VIS-009] saves markup as revisions over an untouched original', async () => {
    const s = await setup();
    const finance = await s.owner.addMember('finance', 'Fin Ance');
    const dispatcher = await s.owner.addMember('dispatcher', 'Dee Dispatch');
    const media = await upload(finance.agent, s.h, s.projectId, png, { fileName: 'leak.png' });
    const url = `/api/v1/media/${media.id}/annotations`;
    const arrow = {
      type: 'arrow',
      from: { x: 0.1, y: 0.1 },
      to: { x: 0.5, y: 0.5 },
      color: 'red',
      stroke: 'medium',
    };
    // Only checked photos can be marked up.
    await finance.agent
      .post(url)
      .set(s.h)
      .send({ baseRevision: null, objects: [arrow] })
      .expect(409);
    await sql.query(`update media_assets set status = 'ready' where id = $1`, [media.id]);

    expect((await finance.agent.get(url).set(s.h).expect(200)).body).toEqual({
      revisions: [],
      selected: null,
    });
    const first = await finance.agent
      .post(url)
      .set(s.h)
      .send({ baseRevision: null, objects: [arrow] });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body).toMatchObject({
      revision: 1,
      shareable: false,
      author: { name: 'Fin Ance' },
    });

    // Invalid shapes and stale bases are refused.
    await finance.agent
      .post(url)
      .set(s.h)
      .send({ baseRevision: 1, objects: [{ ...arrow, to: { x: 2, y: 0 } }] })
      .expect(422);
    await finance.agent.post(url).set(s.h).send({ baseRevision: null, objects: [] }).expect(409);
    // Making markup customer-visible is for media.manage.
    await finance.agent
      .post(url)
      .set(s.h)
      .send({ baseRevision: 1, objects: [arrow], shareable: true })
      .expect(403);
    const second = await dispatcher.agent
      .post(url)
      .set(s.h)
      .send({
        baseRevision: 1,
        shareable: true,
        objects: [
          arrow,
          { type: 'text', at: { x: 0.6, y: 0.6 }, text: 'Leak', color: 'yellow' },
          { type: 'marker', at: { x: 0.2, y: 0.8 }, number: 1, color: 'blue' },
          {
            type: 'pen',
            points: [
              { x: 0.1, y: 0.2 },
              { x: 0.2, y: 0.3 },
            ],
            color: 'green',
            stroke: 'thick',
          },
        ],
      })
      .expect(201);
    expect(second.body.revision).toBe(2);
    // A technician without assignment cannot see it; read-only cannot write.
    const readOnly = await s.owner.addMember('read_only', 'Rita Reader');
    await readOnly.agent.post(url).set(s.h).send({ baseRevision: 2, objects: [] }).expect(403);

    const history = (await readOnly.agent.get(url).set(s.h).expect(200)).body;
    expect(history.revisions.map((r: { revision: number }) => r.revision)).toEqual([2, 1]);
    expect(history.selected.objects).toHaveLength(4);
    const old = (await readOnly.agent.get(`${url}?revision=1`).set(s.h).expect(200)).body;
    expect(old.selected.objects).toEqual([arrow]);
    await readOnly.agent.get(`${url}?revision=9`).set(s.h).expect(404);
    expect((await readOnly.agent.get(`/api/v1/media/${media.id}`).set(s.h)).body).toMatchObject({
      annotationRevision: 2,
    });

    // A pinned comment remembers the markup revision it was made against.
    const comment = await s.owner.agent
      .post(`/api/v1/projects/${s.projectId}/comments`)
      .set(s.h)
      .send({ body: 'See arrow', mediaId: media.id, anchor: { x: 0.5, y: 0.5 } })
      .expect(201);
    expect(comment.body.annotationRevision).toBe(2);

    // Revisions are append-only, and the original is unchanged.
    const appDb = new pg.Client({ connectionString: inject('databaseUrls').app });
    await appDb.connect();
    try {
      await expect(
        appDb.query(`update media_annotation_revisions set shareable = false`),
      ).rejects.toMatchObject({ code: '42501' });
    } finally {
      await appDb.end();
    }
    const feed = (await s.owner.agent.get(`/api/v1/projects/${s.projectId}/activity`).set(s.h)).body
      .data;
    expect(feed[1]).toMatchObject({
      body: 'media.annotated',
      metadata: { revision: 2, shapes: 4 },
    });
  });

  it('[VIS-007] pairs before and after photos with approval for customers', async () => {
    const s = await setup();
    const finance = await s.owner.addMember('finance', 'Fin Ance');
    const before = await upload(s.owner.agent, s.h, s.projectId, png, { fileName: 'before.png' });
    const after = await upload(
      s.owner.agent,
      s.h,
      s.projectId,
      Buffer.concat([png, Buffer.from([1])]),
      {
        fileName: 'after.png',
      },
    );
    const pdf = await upload(
      s.owner.agent,
      s.h,
      s.projectId,
      Buffer.from('%PDF-1.7\n%%EOF'),
      { fileName: 'spec.pdf' },
      'application/pdf',
    );
    const create = (agent: Agent, body: object) =>
      agent.post('/api/v1/media/comparisons').set(s.h).send(body);

    await create(s.owner.agent, {
      projectId: s.projectId,
      title: 'Ridge',
      beforeId: before.id,
      afterId: before.id,
    }).expect(422);
    await create(s.owner.agent, {
      projectId: s.projectId,
      title: 'Ridge',
      beforeId: before.id,
      afterId: pdf.id,
    }).expect(422);
    const pair = await create(finance.agent, {
      projectId: s.projectId,
      title: 'Ridge tiles',
      caption: 'Replaced six tiles',
      beforeId: before.id,
      afterId: after.id,
    });
    expect(pair.status, JSON.stringify(pair.body)).toBe(201);
    expect(pair.body).toMatchObject({
      title: 'Ridge tiles',
      position: 1,
      customerVisible: false,
      canEdit: true,
      before: { id: before.id, originalFilename: 'before.png' },
      after: { id: after.id },
    });
    const second = await create(s.owner.agent, {
      projectId: s.projectId,
      title: 'Gutter',
      beforeId: after.id,
      afterId: before.id,
    }).expect(201);
    expect(second.body.position).toBe(2);

    // Finance edits its own pair but cannot approve it for customers.
    await finance.agent
      .patch(`/api/v1/media/comparisons/${pair.body.id}`)
      .set(s.h)
      .send({ customerVisible: true, version: 1 })
      .expect(403);
    await finance.agent
      .patch(`/api/v1/media/comparisons/${second.body.id}`)
      .set(s.h)
      .send({ title: 'Mine now', version: 1 })
      .expect(403);
    const approved = await s.owner.agent
      .patch(`/api/v1/media/comparisons/${pair.body.id}`)
      .set(s.h)
      .send({ customerVisible: true, caption: 'Six tiles replaced', version: 1 })
      .expect(200);
    expect(approved.body).toMatchObject({ customerVisible: true, version: 2 });
    await s.owner.agent
      .patch(`/api/v1/media/comparisons/${pair.body.id}`)
      .set(s.h)
      .send({ title: 'Stale', version: 1 })
      .expect(409);

    const list = (
      await finance.agent.get(`/api/v1/projects/${s.projectId}/comparisons`).set(s.h).expect(200)
    ).body.data;
    expect(list.map((c: { title: string }) => c.title)).toEqual(['Ridge tiles', 'Gutter']);

    await s.owner.agent
      .post(`/api/v1/media/comparisons/${second.body.id}/archive`)
      .set(s.h)
      .send({ version: 1 })
      .expect(200);
    expect(
      (await s.owner.agent.get(`/api/v1/projects/${s.projectId}/comparisons`).set(s.h)).body.data,
    ).toHaveLength(1);
    const feed = (
      await s.owner.agent.get(`/api/v1/projects/${s.projectId}/activity`).set(s.h)
    ).body.data.map((e: { body: string }) => e.body);
    expect(feed.slice(0, 4)).toEqual([
      'comparison.archived',
      'comparison.updated',
      'comparison.created',
      'comparison.created',
    ]);

    // Another organization sees nothing and cannot pair these photos.
    const other = await ownerWithOrg();
    const oh = { 'X-Organization-Id': other.organizationId };
    await other.agent.get(`/api/v1/projects/${s.projectId}/comparisons`).set(oh).expect(404);
    await other.agent
      .patch(`/api/v1/media/comparisons/${pair.body.id}`)
      .set(oh)
      .send({ title: 'x', version: 2 })
      .expect(404);
    await other.agent
      .post('/api/v1/media/comparisons')
      .set(oh)
      .send({ projectId: s.projectId, title: 'x', beforeId: before.id, afterId: after.id })
      .expect(422);
    await other.agent.get(`/api/v1/media/${before.id}/annotations`).set(oh).expect(404);
  });

  it('[VIS-013] albums, per-item bulk actions and the company feed', async () => {
    const s = await setup();
    const finance = await s.owner.addMember('finance', 'Fin Ance');
    const tech = await s.owner.addMember('technician', 'Tara Tech');
    const bytes = (n: number) => Buffer.concat([png, Buffer.from([n])]);
    const mine = await upload(s.owner.agent, s.h, s.projectId, bytes(1), { fileName: 'a.png' });
    const theirs = await upload(finance.agent, s.h, s.projectId, bytes(2), { fileName: 'b.png' });
    const other = (
      await s.owner.agent
        .post('/api/v1/projects')
        .set(s.h)
        .send({ name: 'Other site', customerId: s.customer.id })
        .expect(201)
    ).body;
    const elsewhere = await upload(s.owner.agent, s.h, other.id, bytes(3), { fileName: 'c.png' });

    // Albums belong to a project.
    const album = await finance.agent
      .post(`/api/v1/projects/${s.projectId}/albums`)
      .set(s.h)
      .send({ name: 'Roof', description: 'Ridge and flashing' });
    expect(album.status, JSON.stringify(album.body)).toBe(201);
    expect(album.body).toMatchObject({ name: 'Roof', itemCount: 0, canEdit: true });

    const bulk = (agent: Agent, body: object) =>
      agent.post('/api/v1/media/bulk-actions').set(s.h).send(body);
    const added = await bulk(finance.agent, {
      action: 'add_to_album',
      albumId: album.body.id,
      mediaIds: [mine.id, theirs.id, elsewhere.id],
    });
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    expect(added.body).toEqual({
      action: 'add_to_album',
      succeeded: [mine.id, theirs.id],
      failed: [{ id: elsewhere.id, code: 'other_project', message: expect.any(String) }],
    });
    const inAlbum = (
      await s.owner.agent
        .get(`/api/v1/projects/${s.projectId}/media?albumId=${album.body.id}`)
        .set(s.h)
        .expect(200)
    ).body.data;
    expect(inAlbum).toHaveLength(2);
    expect(
      (await s.owner.agent.get(`/api/v1/projects/${s.projectId}/albums`).set(s.h)).body.data[0]
        .itemCount,
    ).toBe(2);

    // Per-item authorization: finance tags only its own upload.
    const tagged = await bulk(finance.agent, {
      action: 'tag',
      tags: ['Roof'],
      mediaIds: [mine.id, theirs.id],
    }).expect(200);
    expect(tagged.body.succeeded).toEqual([theirs.id]);
    expect(tagged.body.failed).toEqual([
      { id: mine.id, code: 'forbidden', message: expect.any(String) },
    ]);
    const owned = await bulk(s.owner.agent, {
      action: 'set_category',
      category: 'after',
      mediaIds: [mine.id, theirs.id],
    }).expect(200);
    expect(owned.body.succeeded).toHaveLength(2);

    // Whole-request permissions for move and archive.
    await bulk(finance.agent, { action: 'archive', reason: 'x', mediaIds: [theirs.id] }).expect(
      403,
    );
    await bulk(finance.agent, {
      action: 'move',
      projectId: other.id,
      reason: 'x',
      mediaIds: [theirs.id],
    }).expect(403);
    // Moving leaves the old project's album.
    const moved = await bulk(s.owner.agent, {
      action: 'move',
      projectId: other.id,
      reason: 'Wrong site',
      mediaIds: [theirs.id],
    }).expect(200);
    expect(moved.body.succeeded).toEqual([theirs.id]);
    expect(
      (await s.owner.agent.get(`/api/v1/projects/${s.projectId}/albums`).set(s.h)).body.data[0]
        .itemCount,
    ).toBe(1);

    // The album owner or media.manage removes items; others only their own additions.
    await bulk(s.owner.agent, {
      action: 'remove_from_album',
      albumId: album.body.id,
      mediaIds: [mine.id],
    }).expect(200);
    const archivedAlbum = await finance.agent
      .post(`/api/v1/albums/${album.body.id}/archive`)
      .set(s.h)
      .send({ version: 1 })
      .expect(200);
    expect(archivedAlbum.body.archivedAt).not.toBeNull();
    await bulk(s.owner.agent, {
      action: 'add_to_album',
      albumId: album.body.id,
      mediaIds: [mine.id],
    }).expect(409);

    const feedActions = (
      await s.owner.agent.get(`/api/v1/projects/${s.projectId}/activity`).set(s.h)
    ).body.data.map((e: { body: string }) => e.body);
    expect(feedActions.slice(0, 4)).toEqual([
      'album.archived',
      'album.items_removed',
      'media.moved',
      'media.updated',
    ]);

    // Company feed: every visible project, filterable; technicians see assigned projects only.
    const feed = async (agent: Agent, query = '') =>
      (await agent.get(`/api/v1/media${query}`).set(s.h).expect(200)).body.data.map(
        (m: { originalFilename: string; project: { name: string } }) =>
          `${m.originalFilename}@${m.project.name}`,
      );
    expect(await feed(s.owner.agent)).toEqual([
      'c.png@Other site',
      'b.png@Other site',
      `a.png@${s.job.number} · Roof repair`,
    ]);
    expect(await feed(s.owner.agent, `?projectId=${s.projectId}`)).toEqual([
      `a.png@${s.job.number} · Roof repair`,
    ]);
    expect(await feed(s.owner.agent, `?uploadedBy=${finance.userId}`)).toEqual([
      'b.png@Other site',
    ]);
    expect(await feed(s.owner.agent, '?category=after')).toHaveLength(2);
    expect(await feed(s.owner.agent, '?from=2000-01-01&to=2000-01-02')).toEqual([]);
    expect(await feed(s.owner.agent, `?q=roof`)).toEqual(['b.png@Other site']);
    expect(await feed(tech.agent)).toEqual([]);

    // Another organization's feed and bulk actions do not reach these items.
    const stranger = await ownerWithOrg();
    const oh = { 'X-Organization-Id': stranger.organizationId };
    expect((await stranger.agent.get('/api/v1/media').set(oh).expect(200)).body.data).toEqual([]);
    const theirTry = await stranger.agent
      .post('/api/v1/media/bulk-actions')
      .set(oh)
      .send({ action: 'set_category', category: 'issue', mediaIds: [mine.id] })
      .expect(200);
    expect(theirTry.body.failed).toEqual([
      { id: mine.id, code: 'media_not_found', message: expect.any(String) },
    ]);
  });
});
