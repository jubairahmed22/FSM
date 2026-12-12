import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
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

describe('[VIS-021] photo reports (C.5.7)', () => {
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
        .send({
          customerId: customer.id,
          serviceLocationId: location.id,
          title: 'Loft insulation',
          instructions: 'Alarm code 2468; ladder in the garage',
        })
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

  it('[VIS-005][JOB-002] builds a draft, freezes customer-safe revisions and approves them', async () => {
    const s = await setup();
    const { owner, h } = s;
    const [a, b, c, d, e] = [
      await photo(owner.agent, h, s.projectId),
      await photo(owner.agent, h, s.projectId),
      await photo(owner.agent, h, s.projectId, false),
      await photo(owner.agent, h, s.projectId),
      await photo(owner.agent, h, s.projectId),
    ];
    // Shareable markup on A; internal-only markup on B.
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
    const pair = (title: string) =>
      owner.agent
        .post('/api/v1/media/comparisons')
        .set(h)
        .send({ projectId: s.projectId, title, beforeId: d, afterId: e })
        .expect(201)
        .then((r) => r.body);
    const visible = await pair('Insulation laid');
    const internal = await pair('Internal only');
    await owner.agent
      .patch(`/api/v1/media/comparisons/${visible.id}`)
      .set(h)
      .send({ customerVisible: true, version: 1 })
      .expect(200);

    const url = `/api/v1/projects/${s.projectId}/reports`;
    // Item validation: duplicates and media of other projects are refused.
    const other = await owner.agent
      .post('/api/v1/projects')
      .set(h)
      .send({ name: 'Elsewhere', customerId: s.customer.id })
      .expect(201);
    const foreign = await photo(owner.agent, h, other.body.id);
    const bad = await owner.agent
      .post(url)
      .set(h)
      .send({
        template: 'completion',
        title: 'Loft done',
        items: [
          { kind: 'photo', mediaId: a },
          { kind: 'photo', mediaId: a },
          { kind: 'photo', mediaId: foreign },
        ],
      });
    expect(bad.status).toBe(422);
    expect(bad.body.errors.map((x: { path: string; code: string }) => [x.path, x.code])).toEqual([
      ['body.items.1', 'duplicate_item'],
      ['body.items.2', 'invalid_item'],
    ]);

    const created = await owner.agent
      .post(url)
      .set(h)
      .send({
        template: 'completion',
        title: 'Loft done',
        summary: 'Insulation laid to 300 mm.',
        items: [
          { kind: 'photo', mediaId: a, caption: 'Hatch' },
          { kind: 'photo', mediaId: b },
          { kind: 'photo', mediaId: c },
          { kind: 'comparison', comparisonId: visible.id, caption: 'Before and after' },
          { kind: 'comparison', comparisonId: internal.id },
        ],
      });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const report = created.body;
    expect(report).toMatchObject({
      project: { id: s.projectId },
      template: 'completion',
      version: 1,
      revisions: [],
    });
    expect(report.items.map((i: { available: boolean }) => i.available)).toEqual([
      true,
      true,
      false,
      true,
      false,
    ]);
    expect((await owner.agent.get(url).set(h).expect(200)).body.data).toHaveLength(1);

    // Stale versions are refused.
    await owner.agent
      .patch(`/api/v1/reports/${report.id}`)
      .set(h)
      .send({ title: 'Stale', version: 9 })
      .expect(409);
    const updated = await owner.agent
      .patch(`/api/v1/reports/${report.id}`)
      .set(h)
      .send({ title: 'Loft insulation complete', version: 1 })
      .expect(200);
    expect(updated.body.version).toBe(2);

    // Generating freezes only customer-safe content and queues the PDF.
    await owner.agent
      .post(`/api/v1/reports/${report.id}/revisions`)
      .set(h)
      .send({ version: 1 })
      .expect(409);
    const generated = await owner.agent
      .post(`/api/v1/reports/${report.id}/revisions`)
      .set(h)
      .send({ version: 2 });
    expect(generated.status, JSON.stringify(generated.body)).toBe(201);
    expect(generated.body.revisions).toMatchObject([
      { revision: 1, state: 'pending_review', pdfStatus: 'pending', allowedActions: ['revoke'] },
    ]);
    const outbox = await sql.query(
      `select payload from outbox_events where organization_id = $1 and event_type = 'report.render_requested'`,
      [owner.organizationId],
    );
    expect(outbox.rows).toHaveLength(1);

    const r1 = (
      await owner.agent.get(`/api/v1/reports/${report.id}/revisions/1`).set(h).expect(200)
    ).body;
    expect(r1.content).toMatchObject({
      title: 'Loft insulation complete',
      summary: 'Insulation laid to 300 mm.',
      revision: 1,
      customer: { name: 'Rory Report' },
      job: { number: s.job.number, title: 'Loft insulation' },
    });
    expect(r1.content.items).toMatchObject([
      { kind: 'photo', caption: 'Hatch', photo: { mediaId: a, annotations: [arrow] } },
      { kind: 'photo', caption: '', photo: { mediaId: b, annotations: [] } },
      {
        kind: 'comparison',
        caption: 'Before and after',
        before: { mediaId: d },
        after: { mediaId: e },
      },
    ]);
    // [VIS-005] Customers get the preview derivative, never the original.
    expect(r1.content.items[0].photo.imageUrl).toContain('/preview');
    // No GPS, internal notes or employee data.
    expect(JSON.stringify(r1.content)).not.toMatch(/latitude|longitude|email.*@example|internal/i);
    // [JOB-002] Internal job instructions never reach a customer report.
    expect(JSON.stringify(r1.content)).not.toContain('Alarm code');

    // Not approvable or downloadable until the PDF is made.
    await owner.agent.post(`/api/v1/reports/${report.id}/revisions/1/approve`).set(h).expect(409);
    await owner.agent.get(`/api/v1/reports/${report.id}/revisions/1/pdf`).set(h).expect(409);
    const body = await rendered(owner.organizationId, report.id, 1);

    // Dispatchers prepare reports; approval is for report.approve.
    const dispatcher = await owner.addMember('dispatcher', 'Dee Dispatch');
    await dispatcher.agent
      .post(`/api/v1/reports/${report.id}/revisions/1/approve`)
      .set(h)
      .expect(403);
    const approved = await owner.agent
      .post(`/api/v1/reports/${report.id}/revisions/1/approve`)
      .set(h)
      .expect(200);
    expect(approved.body.revisions[0]).toMatchObject({
      state: 'approved',
      reviewedBy: { name: 'Olive Owner' },
      allowedActions: ['share', 'sign', 'revoke'],
    });
    const pdf = await dispatcher.agent
      .get(`/api/v1/reports/${report.id}/revisions/1/pdf`)
      .set(h)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (x: Buffer) => chunks.push(x));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect(pdf.headers['content-disposition']).toContain('Loft-insulation-complete-r1.pdf');
    expect(Buffer.compare(pdf.body as Buffer, body)).toBe(0);

    // A newer approved revision supersedes the old one.
    await owner.agent
      .post(`/api/v1/reports/${report.id}/revisions`)
      .set(h)
      .send({ version: 2 })
      .expect(201);
    await rendered(owner.organizationId, report.id, 2);
    const second = await owner.agent
      .post(`/api/v1/reports/${report.id}/revisions/2/approve`)
      .set(h)
      .expect(200);
    expect(
      second.body.revisions.map((r: { revision: number; state: string }) => [r.revision, r.state]),
    ).toEqual([
      [2, 'approved'],
      [1, 'superseded'],
    ]);
    await owner.agent.post(`/api/v1/reports/${report.id}/revisions/1/approve`).set(h).expect(409);

    // Revoking needs a reason and cannot be undone.
    await owner.agent
      .post(`/api/v1/reports/${report.id}/revisions/2/revoke`)
      .set(h)
      .send({ reason: '' })
      .expect(422);
    const revoked = await owner.agent
      .post(`/api/v1/reports/${report.id}/revisions/2/revoke`)
      .set(h)
      .send({ reason: 'Wrong address on cover' })
      .expect(200);
    expect(revoked.body.revisions[0]).toMatchObject({
      state: 'revoked',
      revokedReason: 'Wrong address on cover',
      allowedActions: [],
    });
    await owner.agent
      .post(`/api/v1/reports/${report.id}/revisions/2/revoke`)
      .set(h)
      .send({ reason: 'again' })
      .expect(409);
    await owner.agent.get(`/api/v1/reports/${report.id}/revisions/7`).set(h).expect(404);

    // The database keeps revisions immutable whatever the application does.
    const appDb = new pg.Client({ connectionString: inject('databaseUrls').app });
    await appDb.connect();
    try {
      await appDb.query(`select set_config('app.org_id', $1, false)`, [owner.organizationId]);
      await expect(
        appDb.query(`update report_revisions set content = '{}' where report_id = $1`, [report.id]),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        appDb.query(
          `update report_revisions set state = 'approved' where report_id = $1 and revision = 2`,
          [report.id],
        ),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        appDb.query(
          `update report_revisions set pdf_key = 'x' where report_id = $1 and revision = 1`,
          [report.id],
        ),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        appDb.query(`delete from report_revisions where report_id = $1`, [report.id]),
      ).rejects.toMatchObject({ code: '42501' });
    } finally {
      await appDb.end();
    }

    const audit = (
      await sql.query(
        `select action from audit_events where organization_id = $1 and entity_type = 'report' order by occurred_at, id`,
        [owner.organizationId],
      )
    ).rows.map((r) => r.action);
    expect(audit).toEqual([
      'report.created',
      'report.updated',
      'report.generated',
      'report.approved',
      'report.generated',
      'report.approved',
      'report.revoked',
    ]);
  });

  it('refuses empty reports, archived projects and other organizations', async () => {
    const s = await setup();
    const { owner, h } = s;
    const pending = await photo(owner.agent, h, s.projectId, false);
    const report = (
      await owner.agent
        .post(`/api/v1/projects/${s.projectId}/reports`)
        .set(h)
        .send({
          template: 'inspection',
          title: 'Survey',
          items: [{ kind: 'photo', mediaId: pending }],
        })
        .expect(201)
    ).body;
    const empty = await owner.agent
      .post(`/api/v1/reports/${report.id}/revisions`)
      .set(h)
      .send({ version: 1 })
      .expect(422);
    expect(empty.body.errors[0].code).toBe('report_empty');

    const other = await ownerWithOrg();
    const oh = { 'X-Organization-Id': other.organizationId };
    await other.agent.get(`/api/v1/reports/${report.id}`).set(oh).expect(404);
    await other.agent.get(`/api/v1/projects/${s.projectId}/reports`).set(oh).expect(404);
    await other.agent
      .post(`/api/v1/projects/${s.projectId}/reports`)
      .set(oh)
      .send({ template: 'inspection', title: 'x' })
      .expect(404);

    const standalone = (
      await owner.agent
        .post('/api/v1/projects')
        .set(h)
        .send({ name: 'Old site', customerId: s.customer.id })
        .expect(201)
    ).body;
    await owner.agent
      .post(`/api/v1/projects/${standalone.id}/archive`)
      .set(h)
      .send({ version: 1 })
      .expect(200);
    await owner.agent
      .post(`/api/v1/projects/${standalone.id}/reports`)
      .set(h)
      .send({ template: 'inspection', title: 'x' })
      .expect(409);
  });

  it('lets assigned technicians prepare reports but not approve them (C.9)', async () => {
    const s = await setup();
    const { owner, h } = s;
    const tech = await owner.addMember('technician', 'Tara Tech');
    const readOnly = await owner.addMember('read_only', 'Rita Reader');
    const url = `/api/v1/projects/${s.projectId}/reports`;
    await tech.agent.get(url).set(h).expect(404);

    await owner.agent
      .post(`/api/v1/jobs/${s.job.id}/visits`)
      .set(h)
      .send({ assigneeIds: [tech.userId] })
      .expect(201);
    const a = await photo(tech.agent, h, s.projectId);
    const report = await tech.agent
      .post(url)
      .set(h)
      .send({ template: 'progress', title: 'Day one', items: [{ kind: 'photo', mediaId: a }] });
    expect(report.status, JSON.stringify(report.body)).toBe(201);
    await tech.agent
      .post(`/api/v1/reports/${report.body.id}/revisions`)
      .set(h)
      .send({ version: 1 })
      .expect(201);
    await rendered(owner.organizationId, report.body.id, 1);
    await tech.agent
      .post(`/api/v1/reports/${report.body.id}/revisions/1/approve`)
      .set(h)
      .expect(403);

    // Read-only members can read reports but not write them.
    await readOnly.agent.get(`/api/v1/reports/${report.body.id}`).set(h).expect(200);
    await readOnly.agent.post(url).set(h).send({ template: 'progress', title: 'x' }).expect(403);
  });
});
