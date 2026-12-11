import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { STORAGE, type ObjectStorage } from '../src/storage/storage.js';
import { fixtures, type Agent } from './fixtures.js';
import { createTestApp } from './helpers.js';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
let seq = 0;

describe('[VIS-019] customer share links (C.5.8)', () => {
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
        .send({ customerType: 'individual', firstName: 'Rory', lastName: 'Report' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '7 Gallery Road', city: 'Leeds', countryCode: 'GB' })
        .expect(201)
    ).body;
    const job = (
      await owner.agent
        .post('/api/v1/jobs')
        .set(h)
        .send({ customerId: customer.id, serviceLocationId: location.id, title: 'Loft insulation' })
        .expect(201)
    ).body;
    return { owner, h, customer, location, job, projectId: job.project.id as string };
  }

  /** Uploads a photo and marks it processed with a preview, as the worker would. */
  async function photo(agent: Agent, h: Record<string, string>, projectId: string, ready = true) {
    const bytes = Buffer.concat([png, Buffer.from([++seq % 256, seq >> 8])]);
    const session = await agent
      .post(`/api/v1/projects/${projectId}/media/upload-sessions`)
      .set(h)
      .send({
        fileName: `photo-${seq}.png`,
        contentType: 'image/png',
        sizeBytes: bytes.length,
        checksumSha256: sha(bytes),
        capturedAt: '2026-11-02T10:00:00Z',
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
    const id = done.body.id as string;
    if (ready) {
      await sql.query(
        `update media_assets set status = 'ready', width = 1600, height = 1200 where id = $1`,
        [id],
      );
      await sql.query(
        `insert into media_variants (id, organization_id, asset_id, purpose, object_key, content_type,
           width, height, size_bytes, settings)
         select gen_random_uuid(), organization_id, id, p, 'organizations/' || organization_id || '/media/' || id || '/' || p,
           'image/webp', 1600, 1200, 10, '{}'::jsonb
         from media_assets, unnest(array['thumbnail', 'preview']) p where id = $1`,
        [id],
      );
    }
    return id;
  }

  /** Simulates the worker finishing a render. */
  async function rendered(organizationId: string, reportId: string, revision: number) {
    const body = Buffer.from(`%PDF-1.7\n% report ${reportId} r${revision}\n%%EOF`);
    const key = `organizations/${organizationId}/reports/${reportId}/r${revision}.pdf`;
    await app.get<ObjectStorage>(STORAGE).put(key, body, 'application/pdf');
    await sql.query(
      `update report_revisions set pdf_status = 'ready', pdf_key = $1, pdf_sha256 = $2,
         pdf_size_bytes = $3 where report_id = $4 and revision = $5`,
      [key, sha(body), body.length, reportId, revision],
    );
    return body;
  }

  const arrow = {
    type: 'arrow',
    from: { x: 0.1, y: 0.1 },
    to: { x: 0.5, y: 0.5 },
    color: 'red',
    stroke: 'medium',
  };

  const view = (body: object) =>
    request(app.getHttpServer()).post('/api/v1/public/shares/view').send(body);
  const tokenOf = (url: string) => url.split('#')[1]!;

  it('shares only approved report revisions, behind a passcode, and logs every attempt', async () => {
    const s = await setup();
    const { owner, h } = s;
    const a = await photo(owner.agent, h, s.projectId);
    const report = (
      await owner.agent
        .post(`/api/v1/projects/${s.projectId}/reports`)
        .set(h)
        .send({
          template: 'completion',
          title: 'Loft done',
          items: [{ kind: 'photo', mediaId: a }],
        })
        .expect(201)
    ).body;
    await owner.agent
      .post(`/api/v1/reports/${report.id}/revisions`)
      .set(h)
      .send({ version: 1 })
      .expect(201);
    const share = (agent: Agent, extra: object = {}) =>
      agent
        .post(`/api/v1/projects/${s.projectId}/share-links`)
        .set(h)
        .send({
          kind: 'report',
          reportId: report.id,
          revision: 1,
          title: 'Your loft report',
          ...extra,
        });
    const notApproved = await share(owner.agent).expect(409);
    expect(notApproved.body.code).toBe('revision_not_approved');
    const pdfBody = await rendered(owner.organizationId, report.id, 1);
    await owner.agent.post(`/api/v1/reports/${report.id}/revisions/1/approve`).set(h).expect(200);

    // Technicians cannot share; dispatchers can.
    const tech = await owner.addMember('technician', 'Tara Tech');
    await share(tech.agent).expect(403);
    const dispatcher = await owner.addMember('dispatcher', 'Dee Dispatch');
    await share(dispatcher.agent, { expiresInDays: 400 }).expect(422);
    await share(dispatcher.agent, { passcode: 'abc' }).expect(422);
    const created = await share(dispatcher.agent, {
      passcode: 'loft-2026',
      recipientEmail: 'Rory@Example.test',
      expiresInDays: 7,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({
      emailed: true,
      link: {
        kind: 'report',
        report: { id: report.id, title: 'Loft done', revision: 1 },
        title: 'Your loft report',
        recipientEmail: 'rory@example.test',
        hasPasscode: true,
        itemCount: 1,
        state: 'active',
        createdBy: { name: 'Dee Dispatch' },
        accessCount: 0,
      },
    });
    const days = (Date.parse(created.body.link.expiresAt) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThanOrEqual(7);
    expect(created.body.url).toMatch(/\/share#[\w-]{40,}$/);
    const token = tokenOf(created.body.url);
    const stored = await sql.query(
      `select token_hash, passcode_hash from share_links where id = $1`,
      [created.body.link.id],
    );
    expect(stored.rows[0].token_hash).toBe(sha(Buffer.from(token)));
    expect(stored.rows[0].passcode_hash).toMatch(/^scrypt\$/);
    const outbox = await sql.query(
      `select payload from outbox_events where organization_id = $1 and event_type = 'share.email_requested'`,
      [owner.organizationId],
    );
    expect(outbox.rows).toHaveLength(1);
    expect(outbox.rows[0].payload).toMatchObject({ to: 'rory@example.test', hasPasscode: true });
    expect(JSON.stringify(outbox.rows[0].payload)).not.toContain('loft-2026');

    // The recipient needs the passcode.
    expect((await view({ token }).expect(403)).body.code).toBe('passcode_required');
    expect((await view({ token, passcode: 'nope' }).expect(403)).body.code).toBe(
      'passcode_incorrect',
    );
    const seen = (await view({ token, passcode: 'loft-2026' }).expect(200)).body;
    expect(seen).toMatchObject({
      kind: 'report',
      title: 'Your loft report',
      gallery: null,
      report: { title: 'Loft done', items: [{ kind: 'photo', photo: { mediaId: a } }] },
    });
    expect(seen.business).not.toHaveProperty('address');
    const pdf = await request(app.getHttpServer())
      .post('/api/v1/public/shares/pdf')
      .send({ token, passcode: 'loft-2026' })
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (x: Buffer) => chunks.push(x));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(Buffer.compare(pdf.body as Buffer, pdfBody)).toBe(0);

    const detail = (
      await owner.agent.get(`/api/v1/share-links/${created.body.link.id}`).set(h).expect(200)
    ).body;
    expect(detail.access.map((x: { outcome: string }) => x.outcome)).toEqual([
      'downloaded',
      'viewed',
      'denied_passcode',
    ]);
    expect(detail.accessCount).toBe(2);
    expect(detail.lastAccessedAt).not.toBeNull();
    const events = await sql.query(
      `select client_hash, user_agent from share_access_events where link_id = $1`,
      [created.body.link.id],
    );
    // Client addresses are kept only as keyed hashes.
    expect(events.rows.every((r) => /^[0-9a-f]{64}$/.test(r.client_hash))).toBe(true);

    // Withdrawing the revision turns its links off at once.
    await owner.agent
      .post(`/api/v1/reports/${report.id}/revisions/1/revoke`)
      .set(h)
      .send({ reason: 'Wrong customer' })
      .expect(200);
    expect((await view({ token, passcode: 'loft-2026' }).expect(404)).body.code).toBe(
      'link_revoked',
    );
    const after = (
      await owner.agent.get(`/api/v1/share-links/${created.body.link.id}`).set(h).expect(200)
    ).body;
    expect(after).toMatchObject({ state: 'revoked', revokedBy: { name: 'Olive Owner' } });
    expect(after.access[0].outcome).toBe('denied_revoked');
    await owner.agent.post(`/api/v1/share-links/${created.body.link.id}/revoke`).set(h).expect(409);

    // Unknown tokens and other organizations learn nothing.
    expect((await view({ token: 'x'.repeat(43) }).expect(404)).body.code).toBe('link_not_found');
    const other = await ownerWithOrg();
    await other.agent
      .get(`/api/v1/share-links/${created.body.link.id}`)
      .set({ 'X-Organization-Id': other.organizationId })
      .expect(404);
  });

  it('[VIS-005] freezes gallery photos, captions and markup, and expires', async () => {
    const s = await setup();
    const { owner, h } = s;
    const [a, b, pending] = [
      await photo(owner.agent, h, s.projectId),
      await photo(owner.agent, h, s.projectId),
      await photo(owner.agent, h, s.projectId, false),
    ];
    await owner.agent
      .post(`/api/v1/media/${a}/annotations`)
      .set(h)
      .send({ baseRevision: null, objects: [arrow], shareable: true })
      .expect(201);
    await owner.agent
      .post(`/api/v1/media/${b}/annotations`)
      .set(h)
      .send({ baseRevision: null, objects: [arrow] })
      .expect(201);
    await owner.agent
      .patch(`/api/v1/media/${b}`)
      .set(h)
      .send({ caption: 'Eaves vent', version: 1 })
      .expect(200);
    const url = `/api/v1/projects/${s.projectId}/share-links`;
    const bad = await owner.agent
      .post(url)
      .set(h)
      .send({
        kind: 'gallery',
        title: 'Loft photos',
        items: [{ mediaId: a }, { mediaId: a }, { mediaId: pending }],
      })
      .expect(422);
    expect(bad.body.errors.map((e: { code: string }) => e.code)).toEqual([
      'duplicate_item',
      'invalid_item',
    ]);
    const created = await owner.agent
      .post(url)
      .set(h)
      .send({
        kind: 'gallery',
        title: 'Loft photos',
        items: [{ mediaId: a, caption: 'Hatch, insulated' }, { mediaId: b }],
      });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({
      emailed: false,
      link: { kind: 'gallery', report: null, hasPasscode: false, itemCount: 2 },
    });
    const token = tokenOf(created.body.url);

    // Markup made shareable later does not leak into the existing link.
    await owner.agent
      .post(`/api/v1/media/${b}/annotations`)
      .set(h)
      .send({ baseRevision: 1, objects: [arrow, arrow], shareable: true })
      .expect(201);
    await owner.agent
      .patch(`/api/v1/media/${a}`)
      .set(h)
      .send({ caption: 'Renamed later', version: 1 })
      .expect(200);
    const seen = (await view({ token }).expect(200)).body;
    expect(seen).toMatchObject({
      kind: 'gallery',
      report: null,
      business: { name: expect.any(String) },
      gallery: {
        items: [
          { caption: 'Hatch, insulated', photo: { mediaId: a, annotations: [arrow] } },
          { caption: 'Eaves vent', photo: { mediaId: b, annotations: [] } },
        ],
      },
    });
    expect(seen.gallery.items[0].photo.imageUrl).toContain('/preview');
    expect(JSON.stringify(seen)).not.toMatch(/originalFilename|uploadedBy|latitude|photo-\d+\.png/);
    await request(app.getHttpServer())
      .post('/api/v1/public/shares/pdf')
      .send({ token })
      .expect(409);

    // Archived photos stop showing.
    await owner.agent
      .post(`/api/v1/media/${b}/archive`)
      .set(h)
      .send({ reason: 'Blurry', version: 2 })
      .expect(200);
    expect((await view({ token }).expect(200)).body.gallery.items).toHaveLength(1);

    // A link cannot be edited, only turned off; once expired it is refused and logged.
    const appDb = new pg.Client({ connectionString: inject('databaseUrls').app });
    await appDb.connect();
    try {
      await appDb.query(`select set_config('app.org_id', $1, false)`, [owner.organizationId]);
      await expect(
        appDb.query(`update share_links set expires_at = expires_at + interval '1 day'`),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(appDb.query(`delete from share_access_events`)).rejects.toMatchObject({
        code: '42501',
      });
    } finally {
      await appDb.end();
    }
    await sql.query('begin');
    // Test-only: move the link into the past, which the guard forbids at runtime.
    await sql.query(`alter table share_links disable trigger share_links_guard`);
    await sql.query(
      `update share_links set created_at = now() - interval '40 days', expires_at = now() - interval '1 day' where id = $1`,
      [created.body.link.id],
    );
    await sql.query(`alter table share_links enable trigger share_links_guard`);
    await sql.query('commit');
    expect((await view({ token }).expect(404)).body.code).toBe('link_expired');
    const list = (await owner.agent.get(url).set(h).expect(200)).body.data;
    expect(list).toMatchObject([{ id: created.body.link.id, state: 'expired' }]);
    const detail = (
      await owner.agent.get(`/api/v1/share-links/${created.body.link.id}`).set(h).expect(200)
    ).body;
    expect(detail.access.map((x: { outcome: string }) => x.outcome)).toEqual([
      'denied_expired',
      'viewed',
      'viewed',
    ]);
  });

  it('pauses passcode guessing (C.5.8)', async () => {
    const s = await setup();
    const { owner, h } = s;
    const a = await photo(owner.agent, h, s.projectId);
    const created = await owner.agent
      .post(`/api/v1/projects/${s.projectId}/share-links`)
      .set(h)
      .send({ kind: 'gallery', title: 'Photos', passcode: 'right-one', items: [{ mediaId: a }] })
      .expect(201);
    const token = tokenOf(created.body.url);
    for (let i = 0; i < 10; i++) await view({ token, passcode: `wrong-${i}` }).expect(403);
    expect((await view({ token, passcode: 'right-one' }).expect(429)).body.code).toBe(
      'rate_limited',
    );
  });
});
