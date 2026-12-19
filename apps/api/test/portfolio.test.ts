import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures, type Agent } from './fixtures.js';
import { createTestApp } from './helpers.js';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
let seq = 0;

describe('[VIS-029] the public portfolio and its embeddable gallery', () => {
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

  /** A published showcase with one approved photo (and optionally a pair). */
  async function published(
    owner: Awaited<ReturnType<typeof ownerWithOrg>>,
    h: Record<string, string>,
    title: string,
  ) {
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Pat', lastName: title })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({
          line1: '4 Hidden Lane',
          city: 'Leeds',
          region: 'West Yorkshire',
          countryCode: 'GB',
        })
        .expect(201)
    ).body;
    const job = (
      await owner.agent
        .post('/api/v1/jobs')
        .set(h)
        .send({ customerId: customer.id, serviceLocationId: location.id, title })
        .expect(201)
    ).body;
    const projectId = job.project.id as string;
    const mediaId = await photo(owner.agent, h, projectId);
    let s = (
      await owner.agent
        .post('/api/v1/showcases')
        .set(h)
        .send({ projectId, title, serviceCategory: 'Roofing' })
        .expect(201)
    ).body;
    s = (
      await owner.agent
        .post(`/api/v1/showcases/${s.id}/items`)
        .set(h)
        .send({ mediaId, caption: 'Done' })
        .expect(201)
    ).body;
    s = (
      await owner.agent
        .patch(`/api/v1/showcases/${s.id}/items/${s.items[0].id}`)
        .set(h)
        .send({ approved: true })
        .expect(200)
    ).body;
    s = (
      await owner.agent
        .put(`/api/v1/showcases/${s.id}/consent`)
        .set(h)
        .send({ status: 'granted', method: 'written', version: s.version })
        .expect(200)
    ).body;
    await sql.query(`update jobs set status = 'completed' where id = $1`, [job.id]);
    s = (
      await owner.agent
        .post(`/api/v1/showcases/${s.id}/publish`)
        .set(h)
        .send({ version: s.version })
        .expect(200)
    ).body;
    return { showcase: s, mediaId };
  }

  const view = (token: string) =>
    request(app.getHttpServer()).post('/api/v1/public/portfolios/view').send({ token });
  const tokenOf = (p: { publicPath: string | null }) => p.publicPath!.split('/').pop()!;

  it('lists only published showcases a publisher chose, once switched on', async () => {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const dispatcher = await owner.addMember('dispatcher', 'Dee Spatch');
    const tech = await owner.addMember('technician', 'Tia Tech');

    // Nothing exists until first saved; technicians cannot see it at all.
    let p = (await owner.agent.get('/api/v1/portfolio').set(h).expect(200)).body;
    expect(p).toMatchObject({ enabled: false, publicPath: null, version: 0, listedCount: 0 });
    await tech.agent.get('/api/v1/portfolio').set(h).expect(403);
    await dispatcher.agent.get('/api/v1/portfolio').set(h).expect(200);
    await dispatcher.agent
      .put('/api/v1/portfolio')
      .set(h)
      .send({ enabled: true, version: 0 })
      .expect(403);

    const roof = await published(owner, h, 'Slate roof');
    const gutter = await published(owner, h, 'Gutter repair');
    const draft = (
      await owner.agent
        .post('/api/v1/showcases')
        .set(h)
        .send({ projectId: roof.showcase.project.id, title: 'Unpublished draft' })
        .expect(201)
    ).body;

    p = (
      await owner.agent
        .put('/api/v1/portfolio')
        .set(h)
        .send({ headline: 'Our recent work', intro: 'Roofs across Leeds.', version: 0 })
        .expect(200)
    ).body;
    expect(p).toMatchObject({ enabled: false, version: 1, headline: 'Our recent work' });
    expect(p.publicPath).toMatch(/^\/portfolio\/[\w-]{20,}$/);
    expect(p.embedPath).toBe(`${p.publicPath}/embed`);
    // Saved but switched off: not public.
    await view(tokenOf(p)).expect(404);

    p = (
      await owner.agent
        .put('/api/v1/portfolio')
        .set(h)
        .send({ enabled: true, version: 1 })
        .expect(200)
    ).body;
    // Stale versions are refused.
    await owner.agent
      .put('/api/v1/portfolio')
      .set(h)
      .send({ enabled: false, version: 1 })
      .expect(409);
    // On, but nothing chosen yet.
    let page = (await view(tokenOf(p)).expect(200)).body;
    expect(page).toMatchObject({ headline: 'Our recent work', indexable: false, showcases: [] });

    // Choosing is a publish decision.
    await dispatcher.agent
      .patch(`/api/v1/showcases/${roof.showcase.id}`)
      .set(h)
      .send({ inPortfolio: true, version: roof.showcase.version })
      .expect(403);
    const choose = async (id: string, inPortfolio: boolean) => {
      const current = (await owner.agent.get(`/api/v1/showcases/${id}`).set(h).expect(200)).body;
      return (
        await owner.agent
          .patch(`/api/v1/showcases/${id}`)
          .set(h)
          .send({ inPortfolio, version: current.version })
          .expect(200)
      ).body;
    };
    expect((await choose(roof.showcase.id, true)).inPortfolio).toBe(true);
    await choose(gutter.showcase.id, true);
    await choose(draft.id, true);

    page = (await view(tokenOf(p)).expect(200)).body;
    expect(page.showcases.map((s: { title: string }) => s.title)).toEqual([
      'Gutter repair',
      'Slate roof',
    ]);
    expect(page.showcases[1]).toMatchObject({
      serviceCategory: 'Roofing',
      place: null,
      photoCount: 1,
      path: roof.showcase.publicPath,
    });
    expect(page.showcases[1].cover.url).toContain(roof.mediaId);
    expect(JSON.stringify(page)).not.toContain('Hidden Lane');
    expect(page.business.name).toBeTruthy();
    expect((await owner.agent.get('/api/v1/portfolio').set(h).expect(200)).body.listedCount).toBe(
      2,
    );

    // Withdrawn consent drops a showcase off the portfolio with its page.
    const current = (
      await owner.agent.get(`/api/v1/showcases/${gutter.showcase.id}`).set(h).expect(200)
    ).body;
    await owner.agent
      .put(`/api/v1/showcases/${gutter.showcase.id}/consent`)
      .set(h)
      .send({ status: 'withdrawn', method: 'email', version: current.version })
      .expect(200);
    page = (await view(tokenOf(p)).expect(200)).body;
    expect(page.showcases.map((s: { title: string }) => s.title)).toEqual(['Slate roof']);

    // Replacing the link retires the old one.
    const old = tokenOf(p);
    p = (
      await owner.agent
        .post('/api/v1/portfolio/rotate-link')
        .set(h)
        .send({ version: p.version })
        .expect(200)
    ).body;
    expect(tokenOf(p)).not.toBe(old);
    await view(old).expect(404);
    await view(tokenOf(p)).expect(200);

    // Switching off takes it down.
    p = (
      await owner.agent
        .put('/api/v1/portfolio')
        .set(h)
        .send({ enabled: false, version: p.version })
        .expect(200)
    ).body;
    await view(tokenOf(p)).expect(404);

    // Other organizations cannot read or change it.
    const stranger = await ownerWithOrg('Stan Ger');
    const sp = (
      await stranger.agent
        .get('/api/v1/portfolio')
        .set({ 'X-Organization-Id': stranger.organizationId })
        .expect(200)
    ).body;
    expect(sp).toMatchObject({ publicPath: null, listedCount: 0 });

    const { rows } = await sql.query(
      `select action, metadata from audit_events where organization_id = $1 and entity_type = 'portfolio' order by occurred_at, id`,
      [owner.organizationId],
    );
    expect(rows.map((r) => r.action)).toEqual([
      'portfolio.updated',
      'portfolio.updated',
      'portfolio.link_rotated',
      'portfolio.updated',
    ]);
    expect(rows[1]!.metadata).toMatchObject({ changed: ['enabled'], enabled: true });
    const changedShowcase = await sql.query(
      `select metadata from audit_events where entity_id = $1 and action = 'showcase.updated'`,
      [roof.showcase.id],
    );
    expect(changedShowcase.rows[0]!.metadata).toEqual({
      changed: ['inPortfolio'],
      inPortfolio: true,
    });
  });

  it('accepts embed sites only as bare https addresses and keeps them on the public view', async () => {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const bad = await owner.agent
      .put('/api/v1/portfolio')
      .set(h)
      .send({
        embedOrigins: ['https://ok.example.com', 'https://evil.example.com/path'],
        version: 0,
      });
    expect(bad.status).toBe(422);
    expect(JSON.stringify(bad.body)).toContain('https://evil.example.com/path');
    await owner.agent
      .put('/api/v1/portfolio')
      .set(h)
      .send({ embedOrigins: ["https://a.example.com; script-src 'unsafe-inline'"], version: 0 })
      .expect(422);
    await owner.agent
      .put('/api/v1/portfolio')
      .set(h)
      .send({
        embedOrigins: Array.from({ length: 11 }, (_, i) => `https://s${i}.example.com`),
        version: 0,
      })
      .expect(422);
    const p = (
      await owner.agent
        .put('/api/v1/portfolio')
        .set(h)
        .send({
          enabled: true,
          embedOrigins: [
            'https://Shop.Example.com/',
            'https://shop.example.com',
            '',
            'http://localhost:3000',
          ],
          version: 0,
        })
        .expect(200)
    ).body;
    expect(p.embedOrigins).toEqual(['https://shop.example.com', 'http://localhost:3000']);
    const page = (await view(tokenOf(p)).expect(200)).body;
    expect(page.embedOrigins).toEqual(['https://shop.example.com', 'http://localhost:3000']);
    // A token that never existed and a malformed one are both just "not found".
    await view('x'.repeat(24)).expect(404);
    await view('short').expect(422);
  });
});
