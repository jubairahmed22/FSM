import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { MEASUREMENT_METHODS, MEASUREMENT_UNITS } from '@fsm/domain';
import { PROJECT_MEASUREMENT_METHODS, PROJECT_MEASUREMENT_UNITS } from '@fsm/database';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[VIS-028] project measurements labelled with method and device', () => {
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
        .send({ customerType: 'individual', firstName: 'Mia', lastName: 'Measure' })
        .expect(201)
    ).body;
    const project = (
      await owner.agent
        .post('/api/v1/projects')
        .set(h)
        .send({ name: 'Kitchen refit', customerId: customer.id })
        .expect(201)
    ).body;
    return { owner, h, projectId: project.id as string };
  }

  /** Uploads a file through the real upload session and confirms it. */
  async function upload(
    owner: Awaited<ReturnType<typeof setup>>['owner'],
    h: Record<string, string>,
    projectId: string,
    file: { name: string; type: string; body: Buffer },
  ) {
    const session = await owner.agent
      .post(`/api/v1/projects/${projectId}/media/upload-sessions`)
      .set(h)
      .send({
        fileName: file.name,
        contentType: file.type,
        sizeBytes: file.body.length,
        checksumSha256: createHash('sha256').update(file.body).digest('hex'),
      });
    expect(session.status, JSON.stringify(session.body)).toBe(201);
    await fetch(session.body.upload.url, {
      method: 'PUT',
      headers: session.body.upload.headers,
      body: file.body,
    });
    const done = await owner.agent.post(`/api/v1/media/${session.body.media.id}/complete`).set(h);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    return done.body as { id: string; status: string; kind: string; failureReason: string | null };
  }

  it('accepts 3D scan files checked by their contents and links one as a source', async () => {
    const { owner, h, projectId } = await setup();
    const ply = await upload(owner, h, projectId, {
      name: 'hall.ply',
      type: 'model/x-ply',
      body: Buffer.from('ply\nformat ascii 1.0\nelement vertex 1\nend_header\n0 0 0\n'),
    });
    expect(ply).toMatchObject({ status: 'processing', kind: 'document' });

    const obj = await upload(owner, h, projectId, {
      name: 'hall.obj',
      type: 'model/obj',
      body: Buffer.from('# scan export\no Hall\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'),
    });
    expect(obj.status).toBe('processing');

    // An HTML page renamed to .obj is refused and its bytes deleted.
    const fake = await upload(owner, h, projectId, {
      name: 'evil.obj',
      type: 'model/obj',
      body: Buffer.from('<html><script>alert(1)</script></html>'),
    });
    expect(fake).toMatchObject({ status: 'failed', failureReason: 'unsupported_content' });

    const tooBig = await owner.agent
      .post(`/api/v1/projects/${projectId}/media/upload-sessions`)
      .set(h)
      .send({
        fileName: 'huge.usdz',
        contentType: 'model/vnd.usdz+zip',
        sizeBytes: 101 * 1024 * 1024,
        checksumSha256: 'a'.repeat(64),
      });
    expect(tooBig.status).toBe(422);

    const linked = await owner.agent
      .post(`/api/v1/projects/${projectId}/measurements`)
      .set(h)
      .send({
        label: 'Hall length',
        value: 6.2,
        unit: 'm',
        method: 'lidar_scan',
        device: 'iPhone 15 Pro',
        sourceMediaId: ply.id,
      });
    expect(linked.status, JSON.stringify(linked.body)).toBe(201);
    expect(linked.body.source).toEqual({ id: ply.id, name: 'hall.ply' });
  });

  it('keeps the database lists in step with the domain', () => {
    expect([...PROJECT_MEASUREMENT_METHODS]).toEqual([...MEASUREMENT_METHODS]);
    expect([...PROJECT_MEASUREMENT_UNITS]).toEqual([...MEASUREMENT_UNITS]);
  });

  it('records, corrects, archives and audits measurements; sensor methods need a device', async () => {
    const { owner, h, projectId } = await setup();
    const url = `/api/v1/projects/${projectId}/measurements`;

    const noDevice = await owner.agent
      .post(url)
      .set(h)
      .send({ label: 'Floor area', value: 14.2, unit: 'm2', method: 'lidar_scan' });
    expect(noDevice.status).toBe(422);

    const created = await owner.agent.post(url).set(h).send({
      label: 'Floor area',
      value: 14.2,
      unit: 'm2',
      method: 'lidar_scan',
      device: 'iPhone 15 Pro',
      note: 'Copied from the scan app export',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({
      label: 'Floor area',
      value: 14.2,
      unit: 'm2',
      method: 'lidar_scan',
      device: 'iPhone 15 Pro',
      certifiedSurvey: false,
      archived: false,
      version: 1,
    });

    const tape = await owner.agent
      .post(url)
      .set(h)
      .send({ label: 'Window width', value: 1200, unit: 'mm', method: 'tape', device: '' });
    expect(tape.status).toBe(201);
    expect(tape.body.device).toBeNull();

    const zero = await owner.agent
      .post(url)
      .set(h)
      .send({ label: 'Nothing', value: 0, unit: 'm', method: 'tape' });
    expect(zero.status).toBe(422);

    const stale = await owner.agent
      .patch(`/api/v1/measurements/${created.body.id}`)
      .set(h)
      .send({ ...created.body, value: 14.5, sourceMediaId: null, version: 9 });
    expect(stale.status).toBe(409);

    const fixed = await owner.agent.patch(`/api/v1/measurements/${created.body.id}`).set(h).send({
      label: 'Floor area',
      value: 14.5,
      unit: 'm2',
      method: 'lidar_scan',
      device: 'iPhone 15 Pro',
      version: 1,
    });
    expect(fixed.status, JSON.stringify(fixed.body)).toBe(200);
    expect(fixed.body).toMatchObject({ value: 14.5, version: 2, note: null });

    const archived = await owner.agent
      .post(`/api/v1/measurements/${tape.body.id}/archive`)
      .set(h)
      .send({ archived: true, version: 1 });
    expect(archived.status).toBe(200);
    expect(archived.body.archived).toBe(true);

    const active = await owner.agent.get(url).set(h).expect(200);
    expect(active.body.data.map((m: { id: string }) => m.id)).toEqual([created.body.id]);
    const all = await owner.agent.get(`${url}?state=all`).set(h).expect(200);
    expect(all.body.data).toHaveLength(2);

    const { rows } = await sql.query<{ action: string }>(
      `select action from audit_events where organization_id = $1 and entity_id = $2
         and action like 'project.measurement_%' order by occurred_at, id`,
      [owner.organizationId, projectId],
    );
    expect(rows.map((r) => r.action)).toEqual([
      'project.measurement_recorded',
      'project.measurement_recorded',
      'project.measurement_updated',
      'project.measurement_archived',
    ]);
  });

  it('lets only the recorder or a media manager change a measurement, and checks the source file', async () => {
    const { owner, h, projectId } = await setup();
    const finance = await owner.addMember('finance', 'Fin Ance');
    const url = `/api/v1/projects/${projectId}/measurements`;
    const mine = await owner.agent
      .post(url)
      .set(h)
      .send({ label: 'Wall height', value: 2.4, unit: 'm', method: 'laser', device: 'GLM 50' })
      .expect(201);

    const forbidden = await finance.agent
      .patch(`/api/v1/measurements/${mine.body.id}`)
      .set(h)
      .send({ label: 'Wall height', value: 2.5, unit: 'm', method: 'tape', version: 1 });
    expect(forbidden.status).toBe(403);

    const theirs = await finance.agent
      .post(url)
      .set(h)
      .send({ label: 'Door', value: 32, unit: 'in', method: 'tape' });
    expect(theirs.status, JSON.stringify(theirs.body)).toBe(201);
    expect(theirs.body.createdBy.name).toBe('Fin Ance');

    const badSource = await owner.agent.post(url).set(h).send({
      label: 'From a scan',
      value: 3,
      unit: 'm',
      method: 'tape',
      sourceMediaId: '00000000-0000-4000-8000-000000000000',
    });
    expect(badSource.status).toBe(409);
    expect(badSource.body.code).toBe('source_not_in_project');

    const other = await ownerWithOrg('Other Owner');
    const hidden = await other.agent.get(url).set({ 'X-Organization-Id': other.organizationId });
    expect(hidden.status).toBe(404);
  });
});
