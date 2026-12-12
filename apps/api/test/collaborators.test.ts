import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { STORAGE, type ObjectStorage } from '../src/storage/storage.js';
import { fixtures, unique, type Agent } from './fixtures.js';
import { createTestApp } from './helpers.js';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
let seq = 0;

describe('[VIS-020] authenticated external project collaborators (C.5.8)', () => {
  let app: INestApplication;
  let sql: pg.Client;
  const { ownerWithOrg, signUp } = fixtures(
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
        .send({ customerType: 'individual', firstName: 'Cole', lastName: 'Laborator' })
        .expect(201)
    ).body;
    const project = async (name: string) =>
      (
        await owner.agent
          .post('/api/v1/projects')
          .set(h)
          .send({ name, customerId: customer.id })
          .expect(201)
      ).body.id as string;
    return { owner, h, projectId: await project('Roof survey'), other: await project('Other') };
  }

  /** Uploads a photo as staff and marks it processed with a preview, as the worker would. */
  async function staffPhoto(agent: Agent, h: Record<string, string>, projectId: string) {
    const bytes = Buffer.concat([png, Buffer.from([++seq % 256, seq >> 8, 3])]);
    const session = await agent
      .post(`/api/v1/projects/${projectId}/media/upload-sessions`)
      .set(h)
      .send({
        fileName: `roof-${seq}.png`,
        contentType: 'image/png',
        sizeBytes: bytes.length,
        checksumSha256: sha(bytes),
      })
      .expect(201);
    await fetch(session.body.upload.url, {
      method: 'PUT',
      headers: session.body.upload.headers,
      body: bytes,
    });
    const id = (
      await agent.post(`/api/v1/media/${session.body.media.id}/complete`).set(h).expect(200)
    ).body.id as string;
    await ready(id);
    return id;
  }

  async function ready(id: string) {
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

  async function tokenFor(collaboratorId: string) {
    const { rows } = await sql.query<{ url: string }>(
      `select payload->>'acceptUrl' as url from outbox_events
       where aggregate_id = $1 and event_type = 'collaborator.invitation_email_requested'
       order by id desc limit 1`,
      [collaboratorId],
    );
    return rows[0]!.url.split('#')[1]!;
  }

  async function invited(
    s: Awaited<ReturnType<typeof setup>>,
    capabilities: string[] = ['upload', 'comment'],
  ) {
    const email = `${unique('partner')}@example.test`;
    const res = await s.owner.agent
      .post(`/api/v1/projects/${s.projectId}/collaborators`)
      .set(s.h)
      .send({ email: email.toUpperCase(), name: 'Pat Partner', capabilities });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const token = await tokenFor(res.body.collaborator.id);
    expect(res.body.inviteUrl).toContain(`/collaborate/accept#${token}`);
    return { email, id: res.body.collaborator.id as string, token, body: res.body };
  }

  it('invites, emails and accepts only for the invited address', async () => {
    const s = await setup();
    const inv = await invited(s);
    expect(inv.body.collaborator).toMatchObject({
      email: inv.email,
      status: 'invited',
      capabilities: ['upload', 'comment'],
      invitedBy: { name: 'Olive Owner' },
    });
    const queued = await sql.query(
      `select payload from outbox_events where aggregate_id = $1 and event_type = 'collaborator.invitation_email_requested'`,
      [inv.id],
    );
    expect(queued.rows[0].payload).toMatchObject({
      to: inv.email,
      projectName: 'Roof survey',
      capabilities: ['Add photos', 'Read and write comments'],
    });

    // The same address cannot be invited twice while live.
    const again = await s.owner.agent
      .post(`/api/v1/projects/${s.projectId}/collaborators`)
      .set(s.h)
      .send({ email: inv.email, name: 'Pat' });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('collaborator_exists');

    // Team members are not invited as collaborators.
    const member = await s.owner.addMember('technician');
    const mem = await s.owner.agent
      .post(`/api/v1/projects/${s.projectId}/collaborators`)
      .set(s.h)
      .send({ email: member.email, name: 'Tech' });
    expect(mem.body.code).toBe('already_member');

    const anon = await signUp();
    const preview = await anon.agent
      .post('/api/v1/collaborations/preview')
      .send({ token: inv.token })
      .expect(200);
    expect(preview.body).toMatchObject({
      organizationName: 'Acme Heating',
      projectName: 'Roof survey',
      email: inv.email,
      status: 'invited',
    });

    const wrong = await anon.agent.post('/api/v1/collaborations/accept').send({ token: inv.token });
    expect(wrong.status).toBe(409);
    expect(wrong.body.code).toBe('invitation_email_mismatch');

    const partner = await signUp(inv.email, 'Pat Partner');
    const accepted = await partner.agent
      .post('/api/v1/collaborations/accept')
      .send({ token: inv.token })
      .expect(200);
    expect(accepted.body).toMatchObject({ id: inv.id, projectName: 'Roof survey' });
    // The link is single-use.
    await partner.agent
      .post('/api/v1/collaborations/accept')
      .send({ token: inv.token })
      .expect(404);

    const mine = await partner.agent.get('/api/v1/collaborations').expect(200);
    expect(mine.body.data.map((c: { id: string }) => c.id)).toEqual([inv.id]);

    // The collaborator is not a member: organization routes stay closed to them.
    const org = await partner.agent.get('/api/v1/projects').set(s.h);
    expect(org.status).toBe(404);

    const list = await s.owner.agent
      .get(`/api/v1/projects/${s.projectId}/collaborators`)
      .set(s.h)
      .expect(200);
    expect(list.body.data[0]).toMatchObject({ status: 'active', acceptedAt: expect.any(String) });
    const audit = await sql.query<{ action: string }>(
      `select action from audit_events where entity_id = $1 order by occurred_at, id`,
      [inv.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual([
      'collaborator.invited',
      'collaborator.accepted',
    ]);
  });

  it('shows ready photos of that project only, blurred copies included, and enforces capabilities', async () => {
    const s = await setup();
    const shown = await staffPhoto(s.owner.agent, s.h, s.projectId);
    const blurred = await staffPhoto(s.owner.agent, s.h, s.projectId);
    await staffPhoto(s.owner.agent, s.h, s.other);
    await s.owner.agent
      .post(`/api/v1/media/${blurred}/annotations`)
      .set(s.h)
      .send({
        baseRevision: null,
        objects: [{ type: 'blur', x: 0.2, y: 0.2, width: 0.2, height: 0.2 }],
        shareable: false,
      })
      .expect(201);

    const inv = await invited(s, []);
    const partner = await signUp(inv.email, 'Pat Partner');
    await partner.agent
      .post('/api/v1/collaborations/accept')
      .send({ token: inv.token })
      .expect(200);

    const view = await partner.agent.get(`/api/v1/collaborations/${inv.id}`).expect(200);
    expect(view.body).toMatchObject({ projectName: 'Roof survey', capabilities: [] });
    const photos = view.body.photos as { id: string; imageUrl: string | null }[];
    expect(photos.map((p) => p.id).sort()).toEqual([shown, blurred].sort());
    expect(photos.find((p) => p.id === shown)!.imageUrl).toContain('/preview');
    // The blurred copy is not ready yet, so nothing is shown rather than the unblurred preview.
    expect(photos.find((p) => p.id === blurred)!.imageUrl).toBeNull();

    const { rows } = await sql.query<{ object_key: string }>(
      `select object_key from media_redactions where asset_id = $1`,
      [blurred],
    );
    await app.get<ObjectStorage>(STORAGE).put(rows[0]!.object_key, png, 'image/webp');
    await sql.query(
      `update media_redactions set status = 'ready', width = 1600, height = 1200, size_bytes = 10,
         processed_at = now() where asset_id = $1`,
      [blurred],
    );
    const after = await partner.agent.get(`/api/v1/collaborations/${inv.id}`).expect(200);
    const url = (after.body.photos as { id: string; imageUrl: string }[]).find(
      (p) => p.id === blurred,
    )!.imageUrl;
    expect(url).toContain(rows[0]!.object_key.split('/').slice(-2).join('/'));

    // Without capabilities, comments and uploads are refused.
    const c = await partner.agent
      .post(`/api/v1/collaborations/${inv.id}/comments`)
      .send({ mediaId: shown, body: 'Looks good' });
    expect(c.status).toBe(403);
    expect(c.body.code).toBe('capability_missing');
    const u = await partner.agent.post(`/api/v1/collaborations/${inv.id}/uploads`).send({
      fileName: 'x.png',
      contentType: 'image/png',
      sizeBytes: png.length,
      checksumSha256: sha(png),
    });
    expect(u.status).toBe(403);

    // Granting the comment capability applies on the next request.
    await s.owner.agent
      .patch(`/api/v1/project-collaborators/${inv.id}`)
      .set(s.h)
      .send({ capabilities: ['comment'] })
      .expect(200);
    await partner.agent
      .post(`/api/v1/collaborations/${inv.id}/comments`)
      .send({ mediaId: shown, body: 'Looks good' })
      .expect(201);
  });

  it('attributes collaborator uploads and comments, and removal takes effect at once', async () => {
    const s = await setup();
    const staff = await staffPhoto(s.owner.agent, s.h, s.projectId);
    const inv = await invited(s);
    const partner = await signUp(inv.email, 'Pat Partner');
    await partner.agent
      .post('/api/v1/collaborations/accept')
      .send({ token: inv.token })
      .expect(200);

    await s.owner.agent
      .post(`/api/v1/projects/${s.projectId}/comments`)
      .set(s.h)
      .send({ mediaId: staff, body: 'Please check the flashing' })
      .expect(201);
    const mine = await partner.agent
      .post(`/api/v1/collaborations/${inv.id}/comments`)
      .send({ mediaId: staff, body: 'Flashing is fine' })
      .expect(201);
    expect(mine.body.author).toEqual({ name: 'Pat Partner', kind: 'you' });
    const thread = await partner.agent
      .get(`/api/v1/collaborations/${inv.id}/comments?mediaId=${staff}`)
      .expect(200);
    expect(thread.body.data.map((c: { author: object }) => c.author)).toEqual([
      { name: 'Acme Heating', kind: 'team' },
      { name: 'Pat Partner', kind: 'you' },
    ]);
    const staffThread = await s.owner.agent
      .get(`/api/v1/projects/${s.projectId}/comments?mediaId=${staff}`)
      .set(s.h)
      .expect(200);
    expect(
      staffThread.body.data.map((c: { fromCollaborator: boolean }) => c.fromCollaborator),
    ).toEqual([false, true]);

    const bytes = Buffer.concat([png, Buffer.from([++seq % 256, 9])]);
    const started = await partner.agent
      .post(`/api/v1/collaborations/${inv.id}/uploads`)
      .send({
        fileName: 'gutter.png',
        contentType: 'image/png',
        sizeBytes: bytes.length,
        checksumSha256: sha(bytes),
        caption: 'Gutter from the neighbour side',
      })
      .expect(201);
    expect(started.body.photo).toMatchObject({ uploadedByYou: true, status: 'processing' });
    await fetch(started.body.upload.url, {
      method: 'PUT',
      headers: started.body.upload.headers,
      body: bytes,
    });
    const done = await partner.agent
      .post(`/api/v1/collaborations/${inv.id}/uploads/${started.body.photo.id}/complete`)
      .expect(200);
    expect(done.body.status).toBe('processing');
    const asset = await sql.query(
      `select uploaded_by_user_id, uploaded_by_collaborator_id, project_id from media_assets where id = $1`,
      [started.body.photo.id],
    );
    expect(asset.rows[0]).toEqual({
      uploaded_by_user_id: partner.userId,
      uploaded_by_collaborator_id: inv.id,
      project_id: s.projectId,
    });
    // Their own upload shows while it is processing.
    const view = await partner.agent.get(`/api/v1/collaborations/${inv.id}`).expect(200);
    expect(view.body.photos.map((p: { id: string }) => p.id)).toContain(started.body.photo.id);

    // Staff see it in the project library.
    const media = await s.owner.agent
      .get(`/api/v1/projects/${s.projectId}/media`)
      .set(s.h)
      .expect(200);
    expect(media.body.data.map((m: { id: string }) => m.id)).toContain(started.body.photo.id);

    // The database refuses a collaborator row for another user.
    await expect(
      sql.query(
        `insert into project_comments (id, organization_id, project_id, asset_id, body, author_user_id, author_collaborator_id)
         select gen_random_uuid(), organization_id, project_id, $2, 'x', invited_by_user_id, id
         from project_collaborators where id = $1`,
        [inv.id, staff],
      ),
    ).rejects.toMatchObject({ code: '23503' });

    await s.owner.agent.post(`/api/v1/project-collaborators/${inv.id}/revoke`).set(s.h).expect(200);
    const gone = await partner.agent.get(`/api/v1/collaborations/${inv.id}`);
    expect(gone.status).toBe(404);
    expect(gone.body.code).toBe('collaboration_not_found');
    expect((await partner.agent.get('/api/v1/collaborations').expect(200)).body.data).toEqual([]);
  });

  it('expires access, refuses expired invitations and reissues links', async () => {
    const s = await setup();
    const inv = await invited(s);
    await sql.query(
      `update project_collaborators set invitation_expires_at = now() - interval '1 minute' where id = $1`,
      [inv.id],
    );
    const partner = await signUp(inv.email, 'Pat Partner');
    const expired = await partner.agent
      .post('/api/v1/collaborations/accept')
      .send({ token: inv.token });
    expect(expired.body.code).toBe('invitation_expired');

    const resent = await s.owner.agent
      .post(`/api/v1/project-collaborators/${inv.id}/resend`)
      .set(s.h)
      .expect(200);
    expect(resent.body.collaborator.status).toBe('invited');
    const fresh = await tokenFor(inv.id);
    expect(fresh).not.toBe(inv.token);
    await partner.agent
      .post('/api/v1/collaborations/accept')
      .send({ token: inv.token })
      .expect(404);
    await partner.agent.post('/api/v1/collaborations/accept').send({ token: fresh }).expect(200);

    await sql.query(
      `update project_collaborators set access_expires_at = now() - interval '1 second' where id = $1`,
      [inv.id],
    );
    await partner.agent.get(`/api/v1/collaborations/${inv.id}`).expect(404);
    const list = await s.owner.agent
      .get(`/api/v1/projects/${s.projectId}/collaborators`)
      .set(s.h)
      .expect(200);
    expect(list.body.data[0].status).toBe('expired');

    // Technicians without collaborator.manage cannot manage collaborators.
    const tech = await s.owner.addMember('technician');
    const denied = await tech.agent.get(`/api/v1/projects/${s.projectId}/collaborators`).set(s.h);
    expect(denied.status).toBe(403);
  });
});
