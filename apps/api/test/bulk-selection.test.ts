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
let seq = 0;

describe('[VIS-013] downloading, sharing and reporting a photo selection (C.5.4)', () => {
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

  async function report(
    agent: Agent,
    h: Record<string, string>,
    projectId: string,
    mediaId: string,
  ) {
    return (
      await agent
        .post(`/api/v1/projects/${projectId}/reports`)
        .set(h)
        .send({
          template: 'completion',
          title: 'Gate check',
          items: [{ kind: 'photo', mediaId, caption: 'Before' }],
        })
        .expect(201)
    ).body;
  }

  it('signs every chosen original, audits each as a bulk download and reports the rest', async () => {
    const { owner, h, projectId } = await setup();
    const a = await photo(owner.agent, h, projectId);
    const b = await photo(owner.agent, h, projectId);
    const other = await setup();
    const theirs = await photo(other.owner.agent, other.h, other.projectId);
    const missing = '00000000-0000-4000-8000-000000000000';

    const res = await owner.agent
      .post('/api/v1/media/bulk-download')
      .set(h)
      .send({ mediaIds: [a.id, b.id, a.id, theirs.id, missing] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.files.map((f: { id: string }) => f.id)).toEqual([a.id, b.id]);
    expect(res.body.files[0].fileName).toMatch(/^gate-\d+\.png$/);
    expect(res.body.files[0].url).toContain('http');
    expect(res.body.failed.map((f: { id: string }) => f.id)).toEqual([theirs.id, missing]);
    expect(res.body.failed[0].code).toBe('media_not_found');
    expect(Date.parse(res.body.expiresAt)).toBeGreaterThan(Date.now());

    const audits = await sql.query(
      `select entity_id, metadata->>'bulk' as bulk from audit_events
       where organization_id = $1 and action = 'media.downloaded' order by occurred_at, id`,
      [owner.organizationId],
    );
    expect(audits.rows).toEqual([
      { entity_id: a.id, bulk: 'true' },
      { entity_id: b.id, bulk: 'true' },
    ]);
    const theirAudits = await sql.query(
      `select 1 from audit_events where organization_id = $1 and action = 'media.downloaded'`,
      [other.owner.organizationId],
    );
    expect(theirAudits.rowCount).toBe(0);

    await owner.agent.post('/api/v1/media/bulk-download').set(h).send({ mediaIds: [] }).expect(422);
  });

  it('adds a selection to the end of a report, skipping what cannot go in', async () => {
    const { owner, h, projectId } = await setup();
    const first = await photo(owner.agent, h, projectId);
    const second = await photo(owner.agent, h, projectId);
    const third = await photo(owner.agent, h, projectId);
    const elsewhere = await setup();
    const theirs = await photo(elsewhere.owner.agent, elsewhere.h, elsewhere.projectId);
    const draft = await report(owner.agent, h, projectId, first.id);

    const res = await owner.agent
      .post(`/api/v1/reports/${draft.id}/photos`)
      .set(h)
      .send({ mediaIds: [second.id, first.id, theirs.id, third.id], version: draft.version });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.added).toEqual([second.id, third.id]);
    expect(res.body.skipped.map((s: { id: string; code: string }) => [s.id, s.code])).toEqual([
      [first.id, 'duplicate_item'],
      [theirs.id, 'invalid_item'],
    ]);
    expect(res.body.report.version).toBe(draft.version + 1);
    expect(
      res.body.report.items.map((i: { mediaId: string; caption: string }) => [
        i.mediaId,
        i.caption,
      ]),
    ).toEqual([
      [first.id, 'Before'],
      [second.id, ''],
      [third.id, ''],
    ]);

    // A stale version is refused; nothing new to add changes nothing.
    await owner.agent
      .post(`/api/v1/reports/${draft.id}/photos`)
      .set(h)
      .send({ mediaIds: [third.id], version: draft.version })
      .expect(409);
    const again = await owner.agent
      .post(`/api/v1/reports/${draft.id}/photos`)
      .set(h)
      .send({ mediaIds: [third.id], version: res.body.report.version })
      .expect(200);
    expect(again.body.added).toEqual([]);
    expect(again.body.report.version).toBe(res.body.report.version);

    const audits = await sql.query(
      `select metadata->>'added' as added from audit_events
       where entity_id = $1 and action = 'report.updated'`,
      [draft.id],
    );
    expect(audits.rows).toEqual([{ added: '2' }]);

    // Someone else's report is not found.
    await elsewhere.owner.agent
      .post(`/api/v1/reports/${draft.id}/photos`)
      .set(elsewhere.h)
      .send({ mediaIds: [theirs.id], version: 1 })
      .expect(404);
  });

  it('stops at the item limit and says which photos did not fit', async () => {
    const { owner, h, projectId } = await setup();
    const seed = await photo(owner.agent, h, projectId);
    const draft = await report(owner.agent, h, projectId, seed.id);
    // Fill the report to 59 items directly; making 58 more photos over HTTP is slow.
    await sql.query(
      `insert into report_items (organization_id, report_id, position, kind, asset_id, caption)
       select organization_id, id, p, 'photo', $2, ''
       from project_reports, generate_series(1, 58) p where id = $1`,
      [draft.id, seed.id],
    );
    const x = await photo(owner.agent, h, projectId);
    const y = await photo(owner.agent, h, projectId);
    const res = await owner.agent
      .post(`/api/v1/reports/${draft.id}/photos`)
      .set(h)
      .send({ mediaIds: [x.id, y.id], version: draft.version })
      .expect(200);
    expect(res.body.added).toEqual([x.id]);
    expect(res.body.skipped).toEqual([
      { id: y.id, code: 'report_full', message: 'A report can have up to 60 items' },
    ]);
  });
});
