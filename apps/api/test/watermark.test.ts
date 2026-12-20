import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { SweepsService } from '../src/modules/sweeps/sweeps.service.js';
import { ObjectStorage, STORAGE } from '../src/storage/storage.js';
import { fixtures, type Agent } from './fixtures.js';
import { createTestApp } from './helpers.js';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const binary = (r: request.Test) =>
  r.buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });

describe('[VIS-010] logo watermark derivatives', () => {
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
    return { owner, h, projectId: job.project.id as string };
  }

  async function uploadLogo(agent: Agent, h: Record<string, string>) {
    const logo = await sharp({
      create: { width: 200, height: 100, channels: 4, background: '#ff0000' },
    })
      .png()
      .toBuffer();
    const presign = await agent
      .post('/api/v1/settings/branding/logo/upload-url')
      .set(h)
      .send({ contentType: 'image/png', sizeBytes: logo.length })
      .expect(201);
    await fetch(presign.body.uploadUrl, {
      method: 'PUT',
      headers: presign.body.headers,
      body: logo,
    });
    await agent
      .put('/api/v1/settings/branding/logo')
      .set(h)
      .send({ uploadKey: presign.body.uploadKey })
      .expect(200);
  }

  /** A ready photo with a blue 1000×500 preview, as the worker would leave it. */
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

  const pixel = async (img: Buffer, x: number, y: number) => {
    const { data, info } = await sharp(img).raw().toBuffer({ resolveWithObject: true });
    const i = (y * info.width + x) * info.channels;
    return { r: data[i]!, g: data[i + 1]!, b: data[i + 2]! };
  };

  it('keeps one versioned profile per organization that only managers change', async () => {
    const { owner, h } = await setup();
    const tech = await owner.addMember('technician', 'Tia Tech');
    const empty = await tech.agent.get('/api/v1/settings/branding/watermark').set(h).expect(200);
    expect(empty.body).toEqual({
      position: 'bottom_right',
      scalePercent: 20,
      opacityPercent: 70,
      logoReady: false,
      version: 0,
    });
    const change = { position: 'top_left', scalePercent: 30, opacityPercent: 50, version: 0 };
    await tech.agent.put('/api/v1/settings/branding/watermark').set(h).send(change).expect(403);
    await owner.agent
      .put('/api/v1/settings/branding/watermark')
      .set(h)
      .send({ ...change, scalePercent: 80 })
      .expect(422);
    const saved = await owner.agent
      .put('/api/v1/settings/branding/watermark')
      .set(h)
      .send(change)
      .expect(200);
    expect(saved.body).toMatchObject({ position: 'top_left', version: 1, logoReady: false });
    await owner.agent.put('/api/v1/settings/branding/watermark').set(h).send(change).expect(409);
    await owner.agent
      .put('/api/v1/settings/branding/watermark')
      .set(h)
      .send({ ...change, opacityPercent: 90, version: 1 })
      .expect(200);
    const audits = await sql.query(
      `select metadata from audit_events
       where organization_id = $1 and action = 'organization.watermark_updated' order by occurred_at`,
      [owner.organizationId],
    );
    expect(audits.rows.map((r) => r.metadata.changes)).toEqual([
      {
        position: { from: 'bottom_right', to: 'top_left' },
        scalePercent: { from: 20, to: 30 },
        opacityPercent: { from: 70, to: 50 },
      },
      { opacityPercent: { from: 50, to: 90 } },
    ]);
  });

  it('downloads a watermarked copy while the original stays untouched', async () => {
    const { owner, h, projectId } = await setup();
    const p = await photo(owner.agent, h, projectId);
    const download = () => binary(owner.agent.post(`/api/v1/media/${p.id}/watermarked`).set(h));
    await download()
      .expect(409)
      .expect((r) => expect(JSON.parse(r.body.toString()).code).toBe('no_logo'));

    await uploadLogo(owner.agent, h);
    await owner.agent
      .put('/api/v1/settings/branding/watermark')
      .set(h)
      .send({ position: 'bottom_right', scalePercent: 20, opacityPercent: 100, version: 0 })
      .expect(200);
    const res = await download().expect(200);
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(res.headers['content-disposition']).toMatch(/roof-\d+-watermarked\.jpg"$/);
    const jpeg = res.body as Buffer;
    expect(await sharp(jpeg).metadata()).toMatchObject({
      format: 'jpeg',
      width: 1000,
      height: 500,
    });
    // The 200×100 logo sits 15 px in from the bottom-right corner; the rest is the photo.
    expect(await pixel(jpeg, 1000 - 15 - 100, 500 - 15 - 50)).toMatchObject({
      r: expect.toSatisfy((v: number) => v > 200),
      b: expect.toSatisfy((v: number) => v < 60),
    });
    expect(await pixel(jpeg, 100, 100)).toMatchObject({
      r: expect.toSatisfy((v: number) => v < 60),
      b: expect.toSatisfy((v: number) => v > 200),
    });

    // The original object is byte-for-byte what was uploaded; the plain download still works.
    const head = await storage.head(p.originalKey);
    const stored = Buffer.from(await storage.readPrefix(p.originalKey, head!.size));
    expect(sha(stored)).toBe(sha(p.original));
    await owner.agent.post(`/api/v1/media/${p.id}/download`).set(h).expect(200);

    const audit = await sql.query(
      `select action, metadata from audit_events where entity_id = $1 and action like 'media.%download%'
       order by occurred_at`,
      [p.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual([
      'media.watermarked_downloaded',
      'media.downloaded',
    ]);
    expect(audit.rows[0].metadata).toMatchObject({
      blurred: false,
      watermark: { position: 'bottom_right', scalePercent: 20, opacityPercent: 100 },
    });

    // A photo with blur areas leaves only as its blurred copy, so not before it exists.
    const blurred = await photo(owner.agent, h, projectId);
    await owner.agent
      .post(`/api/v1/media/${blurred.id}/annotations`)
      .set(h)
      .send({
        baseRevision: null,
        objects: [{ type: 'blur', x: 0.1, y: 0.1, width: 0.3, height: 0.3 }],
        shareable: false,
      })
      .expect(201);
    await binary(owner.agent.post(`/api/v1/media/${blurred.id}/watermarked`).set(h))
      .expect(409)
      .expect((r) => expect(JSON.parse(r.body.toString()).code).toBe('redaction_pending'));
  });

  it('freezes the profile into a watermarked report revision, and needs a logo', async () => {
    const { owner, h, projectId } = await setup();
    const p = await photo(owner.agent, h, projectId);
    const report = (
      await owner.agent
        .post(`/api/v1/projects/${projectId}/reports`)
        .set(h)
        .send({
          template: 'completion',
          title: 'Roof done',
          watermark: true,
          items: [{ kind: 'photo', mediaId: p.id, caption: 'Ridge' }],
        })
        .expect(201)
    ).body;
    expect(report.watermark).toBe(true);
    await owner.agent
      .post(`/api/v1/reports/${report.id}/revisions`)
      .set(h)
      .send({ version: report.version })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('watermark_needs_logo'));

    await uploadLogo(owner.agent, h);
    await owner.agent
      .put('/api/v1/settings/branding/watermark')
      .set(h)
      .send({ position: 'center', scalePercent: 10, opacityPercent: 40, version: 0 })
      .expect(200);
    await owner.agent
      .post(`/api/v1/reports/${report.id}/revisions`)
      .set(h)
      .send({ version: report.version })
      .expect(201);
    const r1 = await owner.agent.get(`/api/v1/reports/${report.id}/revisions/1`).set(h).expect(200);
    expect(r1.body.content.watermark).toEqual({
      position: 'center',
      scalePercent: 10,
      opacityPercent: 40,
    });

    // Later profile changes do not alter the frozen revision; turning it off leaves none.
    await owner.agent
      .put('/api/v1/settings/branding/watermark')
      .set(h)
      .send({ position: 'top_left', scalePercent: 10, opacityPercent: 40, version: 1 })
      .expect(200);
    const current = (await owner.agent.get(`/api/v1/reports/${report.id}`).set(h)).body;
    const off = (
      await owner.agent
        .patch(`/api/v1/reports/${report.id}`)
        .set(h)
        .send({ watermark: false, version: current.version })
        .expect(200)
    ).body;
    await owner.agent
      .post(`/api/v1/reports/${report.id}/revisions`)
      .set(h)
      .send({ version: off.version })
      .expect(201);
    const again = await owner.agent
      .get(`/api/v1/reports/${report.id}/revisions/1`)
      .set(h)
      .expect(200);
    expect(again.body.content.watermark.position).toBe('center');
    const r2 = await owner.agent.get(`/api/v1/reports/${report.id}/revisions/2`).set(h).expect(200);
    expect(r2.body.content.watermark).toBeNull();
  });
  it('[VIS-010] shares a gallery with the logo only through worker-made copies', async () => {
    const { owner, h, projectId } = await setup();
    const p = await photo(owner.agent, h, projectId);
    const share = (watermark: boolean) =>
      owner.agent
        .post(`/api/v1/projects/${projectId}/share-links`)
        .set(h)
        .send({
          kind: 'gallery',
          title: watermark ? 'Roof (branded)' : 'Roof',
          items: [{ mediaId: p.id }],
          watermark,
          expiresInDays: 7,
        });
    const refused = await share(true);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('no_logo');

    await uploadLogo(owner.agent, h);
    const created = await share(true);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const link = created.body.link;
    expect(link.watermark).toEqual({ ready: 0, pending: 1, failed: 0, removed: 0 });
    const token = (created.body.url as string).split('#')[1]!;
    const queued = await sql.query(
      `select payload from outbox_events where aggregate_id = $1 and event_type = 'share_link.watermark_requested'`,
      [link.id],
    );
    expect(queued.rows[0].payload).toEqual({ linkId: link.id });
    const frozen = await sql.query(`select watermark from share_links where id = $1`, [link.id]);
    expect(frozen.rows[0].watermark).toMatchObject({
      position: 'bottom_right',
      profileVersion: 0,
      logoKey: (
        await sql.query(`select logo_key from organization_settings where organization_id = $1`, [
          owner.organizationId,
        ])
      ).rows[0].logo_key,
    });

    // Until the copy exists the photo is held back, never shown without the logo.
    const view = () =>
      request(app.getHttpServer()).post('/api/v1/public/shares/view').send({ token }).expect(200);
    const waiting = (await view()).body.gallery;
    expect(waiting).toMatchObject({ items: [], preparing: 1 });

    // The worker makes the copy (simulated here; the worker has its own tests).
    const { rows } = await sql.query<{ object_key: string }>(
      `select object_key from share_link_watermarks where link_id = $1`,
      [link.id],
    );
    const key = rows[0]!.object_key;
    expect(key).toContain(`/shares/${link.id}/${p.id}.jpg`);
    const copy = await sharp({
      create: { width: 1000, height: 500, channels: 3, background: '#00ff00' },
    })
      .jpeg()
      .toBuffer();
    await storage.put(key, copy, 'image/jpeg');
    await sql.query(
      `update share_link_watermarks set status = 'ready', width = 1000, height = 500, size_bytes = $2,
         processed_at = now() where link_id = $1`,
      [link.id, copy.length],
    );
    const shown = (await view()).body.gallery;
    expect(shown.preparing).toBe(0);
    expect(shown.items).toHaveLength(1);
    expect(shown.items[0].photo.imageUrl).toContain(`/shares/${link.id}/`);

    const listed = await owner.agent
      .get(`/api/v1/projects/${projectId}/share-links`)
      .set(h)
      .expect(200);
    expect(listed.body.data.find((l: { id: string }) => l.id === link.id).watermark).toEqual({
      ready: 1,
      pending: 0,
      failed: 0,
      removed: 0,
    });

    // A plain gallery of the same photo is unaffected and has no copies.
    const plain = await share(false);
    expect(plain.status).toBe(201);
    expect(plain.body.link.watermark).toBeNull();
    const plainView = await request(app.getHttpServer())
      .post('/api/v1/public/shares/view')
      .send({ token: (plain.body.url as string).split('#')[1] })
      .expect(200);
    expect(plainView.body.gallery.items[0].photo.imageUrl).toContain('/preview');

    const audit = await sql.query(
      `select metadata from audit_events where entity_id = $1 and action = 'share_link.created'`,
      [link.id],
    );
    expect(audit.rows[0].metadata.watermark).toMatchObject({ position: 'bottom_right' });
  });

  it('[VIS-010] queues deletion of the logo copies once a link is turned off or expires', async () => {
    const { owner, h, projectId } = await setup();
    const p = await photo(owner.agent, h, projectId);
    await uploadLogo(owner.agent, h);
    const share = async (title: string, watermark = true) =>
      (
        await owner.agent
          .post(`/api/v1/projects/${projectId}/share-links`)
          .set(h)
          .send({ kind: 'gallery', title, items: [{ mediaId: p.id }], watermark, expiresInDays: 7 })
          .expect(201)
      ).body.link as { id: string };
    const removals = async (linkId: string) =>
      (
        await sql.query(
          `select payload from outbox_events where aggregate_id = $1 and event_type = 'share_link.watermarks_removal_requested'`,
          [linkId],
        )
      ).rows;
    const sweep = () => app.get(SweepsService).runOnce(owner.organizationId);

    // Turning a link off queues the deletion straight away, once.
    const revoked = await share('Turned off');
    await owner.agent.post(`/api/v1/share-links/${revoked.id}/revoke`).set(h).expect(200);
    expect(await removals(revoked.id)).toEqual([{ payload: { linkId: revoked.id } }]);
    expect((await sweep()).watermarkRemovalsQueued).toBe(0);
    expect(await removals(revoked.id)).toHaveLength(1);

    // An expired link is found by the sweep; a live one and a plain one are left alone.
    const expired = await share('Expired');
    const live = await share('Live');
    const plain = await share('Plain', false);
    // Test-only: move links into the past, which the guard forbids at runtime.
    await sql.query('begin');
    await sql.query(`alter table share_links disable trigger share_links_guard`);
    await sql.query(
      `update share_links set created_at = now() - interval '10 days', expires_at = now() - interval '1 day'
        where id = any($1)`,
      [[expired.id, plain.id]],
    );
    await sql.query(`alter table share_links enable trigger share_links_guard`);
    await sql.query('commit');
    expect((await sweep()).watermarkRemovalsQueued).toBe(1);
    expect(await removals(expired.id)).toHaveLength(1);
    expect(await removals(live.id)).toHaveLength(0);
    expect(await removals(plain.id)).toHaveLength(0);
    expect((await sweep()).watermarkRemovalsQueued).toBe(0);
  });
});
