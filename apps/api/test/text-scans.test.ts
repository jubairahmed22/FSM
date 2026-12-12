import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { ObjectStorage, STORAGE } from '../src/storage/storage.js';
import { fixtures, type Agent } from './fixtures.js';
import { createTestApp } from './helpers.js';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

describe('[VIS-008] text scanning of photos', () => {
  let app: INestApplication;
  let sql: pg.Client;
  let storage: ObjectStorage;
  let seq = 0;
  const { ownerWithOrg } = fixtures(
    () => app,
    () => sql,
  );

  beforeAll(async () => {
    app = await createTestApp();
    storage = app.get<ObjectStorage>(STORAGE);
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
        .send({ customerType: 'individual', firstName: 'Wes', lastName: 'Mark' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '5 Brand Rd', city: 'Leeds', countryCode: 'GB' })
        .expect(201)
    ).body;
    const job = (
      await owner.agent
        .post('/api/v1/jobs')
        .set(h)
        .send({ customerId: customer.id, serviceLocationId: location.id, title: 'Roof' })
        .expect(201)
    ).body;
    return {
      owner,
      h,
      customerId: customer.id as string,
      locationId: location.id as string,
      projectId: job.project.id as string,
    };
  }

  /** A ready photo with a preview, as the worker would leave it. */
  async function photo(agent: Agent, h: Record<string, string>, projectId: string) {
    const original = await sharp({
      create: { width: 40, height: 20, channels: 3, background: { r: 0, g: 0, b: seq++ } },
    })
      .png()
      .toBuffer();
    const session = await agent
      .post(`/api/v1/projects/${projectId}/media/upload-sessions`)
      .set(h)
      .send({
        fileName: `roof ${seq}.png`,
        contentType: 'image/png',
        sizeBytes: original.length,
        checksumSha256: sha(original),
      })
      .expect(201);
    await fetch(session.body.upload.url, {
      method: 'PUT',
      headers: session.body.upload.headers,
      body: original,
    });
    const id = session.body.media.id as string;
    await agent.post(`/api/v1/media/${id}/complete`).set(h).expect(200);
    await sql.query(
      `update media_assets set status = 'ready', width = 1000, height = 500 where id = $1`,
      [id],
    );
    const preview = await sharp({
      create: { width: 1000, height: 500, channels: 3, background: '#0000ff' },
    })
      .webp()
      .toBuffer();
    const { rows } = await sql.query<{ organization_id: string; object_key: string }>(
      `insert into media_variants (id, organization_id, asset_id, purpose, object_key, content_type,
         width, height, size_bytes, settings)
       select gen_random_uuid(), organization_id, id, 'preview',
         'organizations/' || organization_id || '/media/' || id || '/preview', 'image/webp',
         1000, 500, $2, '{}'::jsonb
       from media_assets where id = $1 returning organization_id, object_key`,
      [id, preview.length],
    );
    await storage.put(rows[0]!.object_key, preview, 'image/webp');
    const { rows: asset } = await sql.query<{ object_key: string }>(
      `select object_key from media_assets where id = $1`,
      [id],
    );
    return { id, original, originalKey: asset[0]!.object_key };
  }

  /** Fills a pending scan as the worker does. */
  async function finishScan(mediaId: string, text: string) {
    await sql.query(
      `update media_text_scans set status = 'ready', raw_text = $2, text = $2, confidence = 88,
         engine = 'test', processed_at = now(), version = version + 1
       where asset_id = $1`,
      [mediaId, text],
    );
  }

  it('requests a scan, lets people correct the text and finds the photo by it', async () => {
    const { owner, h, projectId } = await setup();
    // Finance can upload but not edit other people's media.
    const finance = await owner.addMember('finance', 'Fin Ance');
    const { id } = await photo(owner.agent, h, projectId);

    const none = await owner.agent.get(`/api/v1/media/${id}/text-scan`).set(h).expect(200);
    expect(none.body).toEqual({ data: null });
    await owner.agent
      .patch(`/api/v1/media/${id}/text-scan`)
      .set(h)
      .send({ text: 'x', version: 1 })
      .expect(404);

    const requested = await owner.agent.post(`/api/v1/media/${id}/text-scan`).set(h).expect(202);
    expect(requested.body).toMatchObject({
      mediaId: id,
      status: 'pending',
      text: null,
      version: 1,
    });
    const { rows: events } = await sql.query(
      `select payload from outbox_events where event_type = 'media.text_scan_requested' and aggregate_id = $1`,
      [id],
    );
    expect(events.map((e) => e.payload)).toEqual([{ mediaId: id, attempt: 1 }]);
    await owner.agent.post(`/api/v1/media/${id}/text-scan`).set(h).expect(409);
    await owner.agent
      .patch(`/api/v1/media/${id}/text-scan`)
      .set(h)
      .send({ text: 'x', version: 1 })
      .expect(409);

    await finishScan(id, 'ACME HEATING\nMODEL: XR-2000\nS/N: AB1234567B');
    const ready = await owner.agent.get(`/api/v1/media/${id}/text-scan`).set(h).expect(200);
    expect(ready.body.data).toMatchObject({
      status: 'ready',
      edited: false,
      confidence: 88,
      version: 2,
      candidates: [
        { field: 'model', value: 'XR-2000' },
        { field: 'serialNumber', value: 'AB1234567B' },
      ],
    });

    // OCR misread an 8 as a B: the uploader corrects it.
    const fixed = await owner.agent
      .patch(`/api/v1/media/${id}/text-scan`)
      .set(h)
      .send({ text: 'ACME HEATING\nMODEL: XR-2000\nS/N: AB12345678  ', version: 2 })
      .expect(200);
    expect(fixed.body).toMatchObject({
      edited: true,
      version: 3,
      text: 'ACME HEATING\nMODEL: XR-2000\nS/N: AB12345678',
      editedBy: { name: 'Olive Owner' },
    });
    expect(fixed.body.candidates).toContainEqual({ field: 'serialNumber', value: 'AB12345678' });
    await owner.agent
      .patch(`/api/v1/media/${id}/text-scan`)
      .set(h)
      .send({ text: 'stale', version: 2 })
      .expect(409);
    await owner.agent
      .patch(`/api/v1/media/${id}/text-scan`)
      .set(h)
      .send({ text: 'x'.repeat(5001), version: 3 })
      .expect(422);

    // Someone else's upload is not theirs to correct, though they can read and rescan it.
    await finance.agent.get(`/api/v1/media/${id}/text-scan`).set(h).expect(200);
    await finance.agent
      .patch(`/api/v1/media/${id}/text-scan`)
      .set(h)
      .send({ text: 'mine now', version: 3 })
      .expect(403);

    const found = await owner.agent
      .get(`/api/v1/projects/${projectId}/media`)
      .query({ q: 'ab12345678' })
      .set(h)
      .expect(200);
    expect(found.body.data.map((m: { id: string }) => m.id)).toEqual([id]);
    const feed = await owner.agent.get('/api/v1/media').query({ q: 'acme' }).set(h).expect(200);
    expect(feed.body.data.map((m: { id: string }) => m.id)).toEqual([id]);

    // A rescan replaces the reading and the corrections.
    const again = await owner.agent.post(`/api/v1/media/${id}/text-scan`).set(h).expect(202);
    expect(again.body).toMatchObject({ status: 'pending', version: 4 });
    const { rows: audit } = await sql.query(
      `select action from audit_events where entity_id = $1 and action like 'media.text_scan%' order by occurred_at`,
      [id],
    );
    expect(audit.map((a) => a.action)).toEqual([
      'media.text_scan_requested',
      'media.text_scan_edited',
      'media.text_scan_requested',
    ]);
  });

  it('only scans checked photos that are not archived', async () => {
    const { owner, h, projectId } = await setup();
    const { id } = await photo(owner.agent, h, projectId);
    await sql.query(`update media_assets set status = 'processing' where id = $1`, [id]);
    const refused = await owner.agent.post(`/api/v1/media/${id}/text-scan`).set(h).expect(409);
    expect(refused.body.code).toBe('not_scannable');
    const outsider = await ownerWithOrg('Other Owner');
    await outsider.agent
      .post(`/api/v1/media/${id}/text-scan`)
      .set({ 'X-Organization-Id': outsider.organizationId })
      .expect(404);
  });

  it('saves a confirmed value to equipment of the project customer only', async () => {
    const { owner, h, projectId, locationId } = await setup();
    const { id } = await photo(owner.agent, h, projectId);
    const equipment = (
      await owner.agent
        .post('/api/v1/assets')
        .set(h)
        .send({ serviceLocationId: locationId, name: 'Boiler' })
        .expect(201)
    ).body;
    const apply = (body: Record<string, unknown>, agent: Agent = owner.agent) =>
      agent.post(`/api/v1/media/${id}/text-scan/apply`).set(h).send(body);
    const valid = {
      assetId: equipment.id,
      field: 'serialNumber',
      value: 'AB12345678',
      assetVersion: equipment.version,
      confirmed: true,
    };
    // Nothing has been read yet.
    await apply(valid).expect(404);
    await owner.agent.post(`/api/v1/media/${id}/text-scan`).set(h).expect(202);
    await finishScan(id, 'S/N: AB12345678');

    await apply({ ...valid, confirmed: false }).expect(422);
    await apply({ ...valid, value: 'x'.repeat(101) }).expect(422);

    // Equipment of another customer reads as missing.
    const other = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Oli', lastName: 'Other' })
        .expect(201)
    ).body;
    const otherLocation = (
      await owner.agent
        .post(`/api/v1/customers/${other.id}/locations`)
        .set(h)
        .send({ line1: '9 Far Rd', city: 'York', countryCode: 'GB' })
        .expect(201)
    ).body;
    const elsewhere = (
      await owner.agent
        .post('/api/v1/assets')
        .set(h)
        .send({ serviceLocationId: otherLocation.id, name: 'Pump' })
        .expect(201)
    ).body;
    await apply({ ...valid, assetId: elsewhere.id, assetVersion: elsewhere.version }).expect(404);

    const finance = await owner.addMember('finance', 'Fin Ance');
    await apply(valid, finance.agent).expect(403);

    const saved = await apply(valid).expect(200);
    expect(saved.body).toMatchObject({ id: equipment.id, serialNumber: 'AB12345678' });
    expect(saved.body.version).toBe(equipment.version + 1);
    await apply({ ...valid, field: 'model', value: 'XR-2000' }).expect(409);

    const { rows } = await sql.query(
      `select action, metadata from audit_events where entity_id = $1 and action = 'asset.updated'`,
      [equipment.id],
    );
    expect(rows).toEqual([
      {
        action: 'asset.updated',
        metadata: expect.objectContaining({
          fields: ['serialNumber'],
          source: 'text_scan',
          mediaId: id,
          projectId,
        }),
      },
    ]);
    const { rows: media } = await sql.query(
      `select metadata from audit_events where entity_id = $1 and action = 'media.text_scan_applied'`,
      [id],
    );
    expect(media[0]!.metadata).toMatchObject({ assetName: 'Boiler', field: 'Serial number' });
  });
});
