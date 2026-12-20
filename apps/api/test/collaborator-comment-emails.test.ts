import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures, unique, type Agent } from './fixtures.js';
import { createTestApp } from './helpers.js';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
let seq = 0;

describe('[VIS-020] comment emails between the team and outside collaborators', () => {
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

  async function joined(s: Awaited<ReturnType<typeof setup>>, capabilities?: string[]) {
    const inv = await invited(s, capabilities);
    const partner = await signUp(inv.email, 'Pat Partner');
    await partner.agent
      .post('/api/v1/collaborations/accept')
      .send({ token: inv.token })
      .expect(200);
    return { ...inv, agent: partner.agent };
  }

  const outbox = async (eventType: string, projectId: string) =>
    (
      await sql.query<{ payload: Record<string, unknown> }>(
        `select payload from outbox_events where aggregate_id = $1 and event_type = $2 order by id`,
        [projectId, eventType],
      )
    ).rows.map((r) => r.payload);
  const noticesTo = async (projectId: string, email: string) =>
    (await outbox('collaborator.comment_email_requested', projectId)).filter((p) => p.to === email);

  it('tells collaborators about team comments on photos, at most once an hour, without the text', async () => {
    const s = await setup();
    const photo = await staffPhoto(s.owner.agent, s.h, s.projectId);
    const partner = await joined(s);
    const uploader = await joined(s, ['upload']);
    const comment = (body: string, onPhoto = true) =>
      s.owner.agent
        .post(`/api/v1/projects/${s.projectId}/comments`)
        .set(s.h)
        .send({ ...(onPhoto ? { mediaId: photo } : {}), body })
        .expect(201);

    // A project comment that is not on a photo is not visible to collaborators.
    await comment('Internal: price check', false);
    expect(await noticesTo(s.projectId, partner.email)).toHaveLength(0);

    await comment('SECRET-NOTE please check the flashing');
    const first = await noticesTo(s.projectId, partner.email);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({
      to: partner.email,
      recipientName: 'Pat Partner',
      projectName: 'Roof survey',
    });
    expect(String(first[0]!.collaborationUrl)).toContain(`/collaborate/${partner.id}`);
    expect(JSON.stringify(first[0])).not.toContain('SECRET-NOTE');
    // Collaborators who may not comment never hear about comments.
    expect(await noticesTo(s.projectId, uploader.email)).toHaveLength(0);

    await comment('And the gutter');
    expect(await noticesTo(s.projectId, partner.email)).toHaveLength(1);
    await sql.query(
      `update project_collaborators set last_comment_email_at = now() - interval '61 minutes' where id = $1`,
      [partner.id],
    );
    await comment('One more thing');
    expect(await noticesTo(s.projectId, partner.email)).toHaveLength(2);

    // Turning the emails off is the collaborator's own choice, and is audited.
    await sql.query(`update project_collaborators set last_comment_email_at = null where id = $1`, [
      partner.id,
    ]);
    const off = await partner.agent
      .put(`/api/v1/collaborations/${partner.id}/preferences`)
      .send({ commentEmails: false })
      .expect(200);
    expect(off.body).toEqual({ commentEmails: false });
    const view = await partner.agent.get(`/api/v1/collaborations/${partner.id}`).expect(200);
    expect(view.body.commentEmails).toBe(false);
    await comment('Nobody is told about this one');
    expect(await noticesTo(s.projectId, partner.email)).toHaveLength(2);
    const audit = await sql.query(
      `select action from audit_events where entity_id = $1 and action = 'collaborator.preferences_updated'`,
      [partner.id],
    );
    expect(audit.rows).toHaveLength(1);

    // Removed collaborators get nothing.
    const removed = await joined(s);
    await s.owner.agent
      .post(`/api/v1/project-collaborators/${removed.id}/revoke`)
      .set(s.h)
      .expect(200);
    await comment('After removal');
    expect(await noticesTo(s.projectId, removed.email)).toHaveLength(0);
  });

  it('tells the inviter when a collaborator comments, and other collaborators too', async () => {
    const s = await setup();
    const photo = await staffPhoto(s.owner.agent, s.h, s.projectId);
    const partner = await joined(s);
    const second = await joined(s);

    await partner.agent
      .post(`/api/v1/collaborations/${partner.id}/comments`)
      .send({ mediaId: photo, body: 'Flashing is <fine>' })
      .expect(201);
    const replies = await outbox('collaborator.reply_email_requested', s.projectId);
    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({
      to: s.owner.email,
      collaboratorName: 'Pat Partner',
      projectName: 'Roof survey',
      excerpt: 'Flashing is <fine>',
    });
    expect(String(replies[0]!.projectUrl)).toContain(`/app/projects/${s.projectId}`);
    // The author is not told about their own comment; the other collaborator is.
    expect(await noticesTo(s.projectId, partner.email)).toHaveLength(0);
    expect(await noticesTo(s.projectId, second.email)).toHaveLength(1);

    // The inviter can turn these off under My notifications.
    await s.owner.agent
      .put('/api/v1/me/notification-preferences')
      .set(s.h)
      .send({ preferences: [{ category: 'collaborator_comments', email: false }] })
      .expect(200);
    await partner.agent
      .post(`/api/v1/collaborations/${partner.id}/comments`)
      .send({ mediaId: photo, body: 'Also the gutter' })
      .expect(201);
    expect(await outbox('collaborator.reply_email_requested', s.projectId)).toHaveLength(1);
    const suppressed = await sql.query(
      `select status, suppress_reason from notification_messages
        where organization_id = $1 and template = 'collaborator_reply' order by created_at`,
      [s.owner.organizationId],
    );
    expect(suppressed.rows.map((r) => r.suppress_reason)).toEqual([null, 'opted_out']);
  });
});
