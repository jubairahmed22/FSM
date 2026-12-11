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

const arrow = {
  type: 'arrow',
  from: { x: 0.1, y: 0.1 },
  to: { x: 0.5, y: 0.5 },
  color: 'red',
  stroke: 'medium',
};
const face = { type: 'blur', x: 0.2, y: 0.2, width: 0.2, height: 0.2 };

describe('[VIS-009] blur areas and redacted export copies (C.5.3, C.10)', () => {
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
        .send({ customerType: 'individual', firstName: 'Bea', lastName: 'Blur' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '3 Privacy Lane', city: 'York', countryCode: 'GB' })
        .expect(201)
    ).body;
    const job = (
      await owner.agent
        .post('/api/v1/jobs')
        .set(h)
        .send({ customerId: customer.id, serviceLocationId: location.id, title: 'Driveway gate' })
        .expect(201)
    ).body;
    return { owner, h, projectId: job.project.id as string };
  }

  /** Uploads a photo and marks it processed with a preview, as the worker would. */
  async function photo(agent: Agent, h: Record<string, string>, projectId: string) {
    const bytes = Buffer.concat([png, Buffer.from([++seq % 256, seq >> 8, 7])]);
    const session = await agent
      .post(`/api/v1/projects/${projectId}/media/upload-sessions`)
      .set(h)
      .send({
        fileName: `gate-${seq}.png`,
        contentType: 'image/png',
        sizeBytes: bytes.length,
        checksumSha256: sha(bytes),
      });
    expect(session.status, JSON.stringify(session.body)).toBe(201);
    await fetch(session.body.upload.url, {
      method: 'PUT',
      headers: session.body.upload.headers,
      body: bytes,
    });
    const done = await agent.post(`/api/v1/media/${session.body.media.id}/complete`).set(h);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const id = done.body.id as string;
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
    return { id, bytes };
  }

  /** Simulates the worker making (or failing to make) the blurred copy. */
  async function redacted(mediaId: string, revision: number, ok = true) {
    const { rows } = await sql.query<{ object_key: string }>(
      `select object_key from media_redactions where asset_id = $1 and revision = $2`,
      [mediaId, revision],
    );
    if (ok) {
      await app.get<ObjectStorage>(STORAGE).put(rows[0]!.object_key, png, 'image/webp');
      await sql.query(
        `update media_redactions set status = 'ready', width = 1600, height = 1200, size_bytes = $3,
           processed_at = now() where asset_id = $1 and revision = $2`,
        [mediaId, revision, png.length],
      );
    } else {
      await sql.query(
        `update media_redactions set status = 'failed', failure_reason = 'unreadable_image'
         where asset_id = $1 and revision = $2`,
        [mediaId, revision],
      );
    }
    return rows[0]!.object_key;
  }

  const view = (token: string) =>
    request(app.getHttpServer()).post('/api/v1/public/shares/view').send({ token }).expect(200);

  it('shows customers only the blurred copy, and only managers can uncover an area', async () => {
    const { owner, h, projectId } = await setup();
    // Finance can upload and mark up their own photos but does not manage media.
    const fin = await owner.addMember('finance', 'Fin Ance');
    const gate = await photo(fin.agent, h, projectId);
    const markup = (agent: Agent, base: number | null, objects: object[], shareable = false) =>
      agent
        .post(`/api/v1/media/${gate.id}/annotations`)
        .set(h)
        .send({ baseRevision: base, objects, shareable });

    const first = await markup(fin.agent, null, [face, arrow]).expect(201);
    expect(first.body).toMatchObject({
      revision: 1,
      shareable: false,
      redaction: { status: 'pending', regions: 1 },
    });
    const queued = await sql.query(
      `select payload from outbox_events where event_type = 'media.redaction_requested' and aggregate_id = $1`,
      [gate.id],
    );
    expect(queued.rows).toEqual([{ payload: { mediaId: gate.id, revision: 1 } }]);

    // Until the copy exists, nothing customer-facing can be made from the photo.
    const report = (
      await owner.agent
        .post(`/api/v1/projects/${projectId}/reports`)
        .set(h)
        .send({
          template: 'completion',
          title: 'Gate fitted',
          items: [{ kind: 'photo', mediaId: gate.id }],
        })
        .expect(201)
    ).body;
    const early = await owner.agent
      .post(`/api/v1/reports/${report.id}/revisions`)
      .set(h)
      .send({ version: report.version })
      .expect(409);
    expect(early.body.code).toBe('redaction_pending');
    const gallery = () =>
      owner.agent
        .post(`/api/v1/projects/${projectId}/share-links`)
        .set(h)
        .send({ kind: 'gallery', title: 'Gate photos', items: [{ mediaId: gate.id }] });
    expect((await gallery().expect(422)).body.errors[0].code).toBe('redaction_pending');

    const key1 = await redacted(gate.id, 1);
    expect(key1).toMatch(/\/redacted-r1\.webp$/);
    const history = await fin.agent.get(`/api/v1/media/${gate.id}/annotations`).set(h).expect(200);
    expect(history.body.selected.redaction).toEqual({ status: 'ready', regions: 1 });

    // The gallery shows the blurred copy; internal markup stays hidden.
    const link1 = (await gallery().expect(201)).body;
    const seen1 = (await view(link1.url.split('#')[1])).body.gallery.items[0].photo;
    expect(seen1.imageUrl).toContain('redacted-r1.webp');
    expect(seen1.imageUrl).not.toContain('/preview');
    expect(seen1.annotations).toEqual([]);

    // So does the report revision.
    await owner.agent
      .post(`/api/v1/reports/${report.id}/revisions`)
      .set(h)
      .send({ version: report.version })
      .expect(201);
    const revision = await owner.agent
      .get(`/api/v1/reports/${report.id}/revisions/1`)
      .set(h)
      .expect(200);
    expect(revision.body.content.items[0].photo.imageUrl).toContain('redacted-r1.webp');
    const stored = await sql.query(
      `select content->'items'->0->'photo'->>'imageKey' as key from report_revisions where report_id = $1`,
      [report.id],
    );
    expect(stored.rows[0].key).toBe(key1);

    // Without media.manage, blur can be added or grown but not removed, moved or shrunk.
    const removed = await markup(fin.agent, 1, [arrow]).expect(403);
    expect(removed.body.detail).toMatch(/add blur but not remove/);
    await markup(fin.agent, 1, [{ ...face, x: 0.5 }]).expect(403);
    await markup(fin.agent, 1, [{ ...face, width: 0.1 }, arrow]).expect(403);
    await markup(fin.agent, 1, [
      { ...face, x: 0.1, y: 0.1, width: 0.4, height: 0.4 },
      arrow,
    ]).expect(201);

    // Shared markup is drawn over the blurred copy, without the blur shape itself.
    await markup(
      owner.agent,
      2,
      [{ ...face, x: 0.1, y: 0.1, width: 0.4, height: 0.4 }, arrow],
      true,
    ).expect(201);
    await redacted(gate.id, 2);
    await redacted(gate.id, 3);
    const link3 = (await gallery().expect(201)).body;
    const seen3 = (await view(link3.url.split('#')[1])).body.gallery.items[0].photo;
    expect(seen3.imageUrl).toContain('redacted-r3.webp');
    expect(seen3.annotations).toEqual([arrow]);
    // The earlier link keeps the copy it was made with.
    expect((await view(link1.url.split('#')[1])).body.gallery.items[0].photo.imageUrl).toContain(
      'redacted-r1.webp',
    );

    // A manager may uncover the area again; later exports then use the plain preview.
    const uncovered = await markup(owner.agent, 3, [arrow], true).expect(201);
    expect(uncovered.body.redaction).toBeNull();
    const link4 = (await gallery().expect(201)).body;
    expect((await view(link4.url.split('#')[1])).body.gallery.items[0].photo.imageUrl).toContain(
      '/preview',
    );

    // The original is never touched, and every revision is audited with its blur count.
    const original = await sql.query(`select checksum_sha256 from media_assets where id = $1`, [
      gate.id,
    ]);
    expect(original.rows[0].checksum_sha256).toBe(sha(gate.bytes));
    const audits = await sql.query(
      `select metadata->>'blurredAreas' as blurs from audit_events
       where entity_id = $1 and action = 'media.annotated' order by occurred_at, id`,
      [gate.id],
    );
    expect(audits.rows.map((r) => r.blurs)).toEqual(['1', '1', '1', null]);
  });

  it('refuses a report while a blurred copy could not be made', async () => {
    const { owner, h, projectId } = await setup();
    const p = await photo(owner.agent, h, projectId);
    await owner.agent
      .post(`/api/v1/media/${p.id}/annotations`)
      .set(h)
      .send({ baseRevision: null, objects: [face] })
      .expect(201);
    await redacted(p.id, 1, false);
    const report = (
      await owner.agent
        .post(`/api/v1/projects/${projectId}/reports`)
        .set(h)
        .send({ template: 'completion', title: 'Gate', items: [{ kind: 'photo', mediaId: p.id }] })
        .expect(201)
    ).body;
    const res = await owner.agent
      .post(`/api/v1/reports/${report.id}/revisions`)
      .set(h)
      .send({ version: report.version })
      .expect(409);
    expect(res.body.code).toBe('redaction_failed');
    expect(res.body.detail).toContain(`gate-`);
    const gallery = await owner.agent
      .post(`/api/v1/projects/${projectId}/share-links`)
      .set(h)
      .send({ kind: 'gallery', title: 'Gate', items: [{ mediaId: p.id }] })
      .expect(422);
    expect(gallery.body.errors[0].code).toBe('redaction_failed');
  });
});
