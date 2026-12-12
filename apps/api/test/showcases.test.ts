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
const face = { type: 'blur', x: 0.2, y: 0.2, width: 0.2, height: 0.2 };

describe('[VIS-029] showcases of approved, consented photos (C.5.9)', () => {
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
        .send({ customerType: 'individual', firstName: 'Sam', lastName: 'Show' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({
          line1: '9 Private Row',
          city: 'York',
          region: 'North Yorkshire',
          countryCode: 'GB',
        })
        .expect(201)
    ).body;
    const job = (
      await owner.agent
        .post('/api/v1/jobs')
        .set(h)
        .send({ customerId: customer.id, serviceLocationId: location.id, title: 'Patio' })
        .expect(201)
    ).body;
    return { owner, h, job, projectId: job.project.id as string };
  }

  /** Uploads a photo and marks it processed with a preview, as the worker would. */
  async function photo(agent: Agent, h: Record<string, string>, projectId: string) {
    const bytes = Buffer.concat([png, Buffer.from([++seq % 256, seq >> 8, 9])]);
    const session = await agent
      .post(`/api/v1/projects/${projectId}/media/upload-sessions`)
      .set(h)
      .send({
        fileName: `patio-${seq}.png`,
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
    return id;
  }

  async function redacted(mediaId: string, revision: number) {
    const { rows } = await sql.query<{ object_key: string }>(
      `select object_key from media_redactions where asset_id = $1 and revision = $2`,
      [mediaId, revision],
    );
    await app.get<ObjectStorage>(STORAGE).put(rows[0]!.object_key, png, 'image/webp');
    await sql.query(
      `update media_redactions set status = 'ready', width = 1600, height = 1200, size_bytes = $3,
         processed_at = now() where asset_id = $1 and revision = $2`,
      [mediaId, revision, png.length],
    );
    return rows[0]!.object_key;
  }

  const view = (token: string) =>
    request(app.getHttpServer()).post('/api/v1/public/showcases/view').send({ token });
  const tokenOf = (s: { publicPath: string }) => s.publicPath.split('/').pop()!;

  it('publishes only approved items once consent is recorded and the job is completed', async () => {
    const { owner, h, job, projectId } = await setup();
    const dispatcher = await owner.addMember('dispatcher', 'Dee Spatch');
    const tech = await owner.addMember('technician', 'Tia Tech');
    const before = await photo(owner.agent, h, projectId);
    const after = await photo(owner.agent, h, projectId);
    const extra = await photo(owner.agent, h, projectId);
    const pair = (
      await owner.agent
        .post('/api/v1/media/comparisons')
        .set(h)
        .send({ projectId, title: 'Patio', beforeId: before, afterId: after })
        .expect(201)
    ).body;

    await tech.agent
      .post('/api/v1/showcases')
      .set(h)
      .send({ projectId, title: 'Nope' })
      .expect(403);
    let s = (
      await dispatcher.agent
        .post('/api/v1/showcases')
        .set(h)
        .send({ projectId, title: 'Sandstone patio', serviceCategory: 'Landscaping' })
        .expect(201)
    ).body;
    expect(s).toMatchObject({
      status: 'draft',
      locationDisplay: 'hidden',
      place: null,
      indexable: false,
      consent: { status: 'not_recorded' },
      publishBlocker: 'Record the customer’s consent before publishing.',
    });
    expect(s.publicPath).toMatch(/^\/showcase\/[\w-]{20,}$/);
    // Nothing is public before publishing.
    await view(tokenOf(s)).expect(404);

    const add = (body: object) =>
      dispatcher.agent.post(`/api/v1/showcases/${s.id}/items`).set(h).send(body);
    s = (await add({ comparisonId: pair.id, caption: 'Before and after' }).expect(201)).body;
    s = (await add({ mediaId: extra, caption: 'Finished edging' }).expect(201)).body;
    await add({ mediaId: extra }).expect(409);
    await add({ mediaId: before, comparisonId: pair.id }).expect(422);
    expect(s.items.map((i: { kind: string }) => i.kind)).toEqual(['pair', 'photo']);
    const [pairItem, photoItem] = s.items;

    // Drafting staff cannot approve, record consent or publish.
    await dispatcher.agent
      .patch(`/api/v1/showcases/${s.id}/items/${pairItem.id}`)
      .set(h)
      .send({ approved: true })
      .expect(403);
    await dispatcher.agent
      .put(`/api/v1/showcases/${s.id}/consent`)
      .set(h)
      .send({ status: 'granted', method: 'written', version: s.version })
      .expect(403);
    await dispatcher.agent
      .patch(`/api/v1/showcases/${s.id}`)
      .set(h)
      .send({ indexable: true, version: s.version })
      .expect(403);

    const owned = (path: string, body: object, method: 'put' | 'patch' | 'post' = 'post') =>
      owner.agent[method](`/api/v1/showcases/${s.id}${path}`).set(h).send(body);
    const publish = () => owned('/publish', { version: s.version });
    expect((await publish().expect(409)).body.code).toBe('cannot_publish');
    s = (
      await owned(
        '/consent',
        { status: 'granted', method: 'email', note: 'Reply of 3 May', version: s.version },
        'put',
      ).expect(200)
    ).body;
    expect(s.consent).toMatchObject({
      status: 'granted',
      method: 'email',
      recordedBy: { name: 'Olive Owner' },
    });
    expect(s.publishBlocker).toBe('Showcases are published once the job is completed.');
    await sql.query(`update jobs set status = 'completed' where id = $1`, [job.id]);
    s = (await owner.agent.get(`/api/v1/showcases/${s.id}`).set(h).expect(200)).body;
    expect(s.publishBlocker).toBe('Approve at least one photo before publishing.');
    s = (await owned(`/items/${pairItem.id}`, { approved: true }, 'patch').expect(200)).body;
    expect(s.items[0].approvedBy).toMatchObject({ name: 'Olive Owner' });
    s = (
      await owned(
        '/',
        { locationDisplay: 'city', indexable: true, version: s.version },
        'patch',
      ).expect(200)
    ).body;
    expect(s.place).toBe('York, North Yorkshire');
    s = (await publish().expect(200)).body;
    expect(s).toMatchObject({ status: 'published', approvedCount: 1, itemCount: 2 });

    // The public page shows the approved pair only, never the street address.
    const page = (await view(tokenOf(s)).expect(200)).body;
    expect(page).toMatchObject({
      title: 'Sandstone patio',
      serviceCategory: 'Landscaping',
      place: 'York, North Yorkshire',
      indexable: true,
      items: [{ kind: 'pair', caption: 'Before and after' }],
    });
    expect(JSON.stringify(page)).not.toContain('Private Row');
    expect(page.items[0].pairedImage.url).toContain(after);

    // A drafting edit to public words needs approving again; the item drops off the page.
    s = (await owned(`/items/${photoItem.id}`, { approved: true }, 'patch').expect(200)).body;
    expect((await view(tokenOf(s)).expect(200)).body.items).toHaveLength(2);
    s = (
      await dispatcher.agent
        .patch(`/api/v1/showcases/${s.id}/items/${photoItem.id}`)
        .set(h)
        .send({ caption: 'Edging, with the neighbours’ house' })
        .expect(200)
    ).body;
    expect(s.items[1].approvedBy).toBeNull();
    expect((await view(tokenOf(s)).expect(200)).body.items).toHaveLength(1);

    // Withdrawing consent takes the page down at once.
    s = (
      await owned(
        '/consent',
        { status: 'withdrawn', method: 'verbal', version: s.version },
        'put',
      ).expect(200)
    ).body;
    expect(s.status).toBe('draft');
    await view(tokenOf(s)).expect(404);
    expect((await publish().expect(409)).body.detail).toBe(
      'Record the customer’s consent before publishing.',
    );

    // Other organizations see nothing.
    const stranger = await ownerWithOrg('Stan Ger');
    await stranger.agent
      .get(`/api/v1/showcases/${s.id}`)
      .set({ 'X-Organization-Id': stranger.organizationId })
      .expect(404);
    const listed = await dispatcher.agent
      .get(`/api/v1/showcases?projectId=${projectId}`)
      .set(h)
      .expect(200);
    expect(listed.body.data).toMatchObject([{ id: s.id, itemCount: 2, approvedCount: 1 }]);

    const { rows } = await sql.query(
      `select action, metadata from audit_events where entity_type = 'showcase' and entity_id = $1 order by occurred_at, id`,
      [s.id],
    );
    const actions = rows.map((r) => r.action);
    expect(actions[0]).toBe('showcase.created');
    for (const a of [
      'showcase.item_added',
      'showcase.consent_recorded',
      'showcase.item_approved',
      'showcase.published',
      'showcase.item_caption_changed',
      'showcase.unpublished',
    ]) {
      expect(actions).toContain(a);
    }
    expect(rows.find((r) => r.action === 'showcase.unpublished')!.metadata).toEqual({
      reason: 'consent_withdrawn',
    });
  });

  it('shows a blurred photo only as the blurred copy frozen when it was approved', async () => {
    const { owner, h, job, projectId } = await setup();
    await sql.query(`update jobs set status = 'completed' where id = $1`, [job.id]);
    const gate = await photo(owner.agent, h, projectId);
    await owner.agent
      .post(`/api/v1/media/${gate}/annotations`)
      .set(h)
      .send({ baseRevision: null, objects: [face], shareable: false })
      .expect(201);
    let s = (
      await owner.agent
        .post('/api/v1/showcases')
        .set(h)
        .send({ projectId, title: 'Gate' })
        .expect(201)
    ).body;
    s = (
      await owner.agent
        .post(`/api/v1/showcases/${s.id}/items`)
        .set(h)
        .send({ mediaId: gate })
        .expect(201)
    ).body;
    const item = s.items[0];
    const approve = () =>
      owner.agent
        .patch(`/api/v1/showcases/${s.id}/items/${item.id}`)
        .set(h)
        .send({ approved: true });
    expect((await approve().expect(409)).body.code).toBe('redaction_not_ready');
    const copy = await redacted(gate, 1);
    s = (await approve().expect(200)).body;
    s = (
      await owner.agent
        .put(`/api/v1/showcases/${s.id}/consent`)
        .set(h)
        .send({ status: 'granted', method: 'written', version: s.version })
        .expect(200)
    ).body;
    s = (
      await owner.agent
        .post(`/api/v1/showcases/${s.id}/publish`)
        .set(h)
        .send({ version: s.version })
        .expect(200)
    ).body;
    const url = (await view(tokenOf(s)).expect(200)).body.items[0].image.url as string;
    expect(decodeURIComponent(url)).toContain(copy);
    expect(url).not.toContain('/preview');

    // Later markup does not change what was approved.
    await owner.agent
      .post(`/api/v1/media/${gate}/annotations`)
      .set(h)
      .send({ baseRevision: 1, objects: [], shareable: false })
      .expect(201);
    const still = (await view(tokenOf(s)).expect(200)).body.items[0].image.url as string;
    expect(decodeURIComponent(still)).toContain(copy);

    // Archiving the only approved photo leaves nothing to show, so the page comes down.
    const media = (await owner.agent.get(`/api/v1/media/${gate}`).set(h).expect(200)).body;
    await owner.agent
      .post(`/api/v1/media/${gate}/archive`)
      .set(h)
      .send({ reason: 'Wrong site', version: media.version })
      .expect(200);
    await view(tokenOf(s)).expect(404);
  });
});
