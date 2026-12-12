import { createHash, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures, type Agent } from './fixtures.js';
import { createTestApp } from './helpers.js';

const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const png = Buffer.from(PNG_B64, 'base64');
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const op = () => ({ operationId: randomUUID(), occurredAt: new Date().toISOString() });

const binary = (r: request.Test) =>
  r.buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });

describe('[VIS-017] checklist PDF export', () => {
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

  /** A ready photo whose thumbnail is the uploaded PNG itself, as if the worker had run. */
  async function photo(agent: Agent, h: Record<string, string>, projectId: string) {
    const session = await agent
      .post(`/api/v1/projects/${projectId}/media/upload-sessions`)
      .set(h)
      .send({
        fileName: 'valve.png',
        contentType: 'image/png',
        sizeBytes: png.length,
        checksumSha256: sha(png),
      })
      .expect(201);
    await fetch(session.body.upload.url, {
      method: 'PUT',
      headers: session.body.upload.headers,
      body: png,
    });
    await agent.post(`/api/v1/media/${session.body.media.id}/complete`).set(h).expect(200);
    const id = session.body.media.id as string;
    await sql.query(
      `update media_assets set status = 'ready', width = 1, height = 1 where id = $1`,
      [id],
    );
    await sql.query(
      `insert into media_variants (id, organization_id, asset_id, purpose, object_key, content_type,
         width, height, size_bytes, settings)
       select gen_random_uuid(), organization_id, id, 'thumbnail', object_key, 'image/png', 1, 1,
         $2, '{}'::jsonb
       from media_assets where id = $1`,
      [id, png.length],
    );
    return id;
  }

  it('exports answers, evidence, exceptions and signatures; withholds unblurred photos', async () => {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const tara = await owner.addMember('technician', 'Tara Tech');
    const other = await owner.addMember('technician', 'Otto Other');
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Petra', lastName: 'Print' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '9 Paper St', city: 'Leeds', countryCode: 'GB' })
        .expect(201)
    ).body;
    const job = (
      await owner.agent
        .post('/api/v1/jobs')
        .set(h)
        .send({ customerId: customer.id, serviceLocationId: location.id, title: 'Boiler check' })
        .expect(201)
    ).body;
    const visit = (
      await owner.agent
        .post(`/api/v1/jobs/${job.id}/visits`)
        .set(h)
        .send({
          startAt: minutesAgo(30),
          endAt: new Date(Date.now() + 60 * 60_000).toISOString(),
          assigneeIds: [tara.userId],
          override: { reason: 'Test window' },
        })
        .expect(201)
    ).body.visits[0];
    let template = (
      await owner.agent
        .post('/api/v1/checklist-templates')
        .set(h)
        .send({
          name: 'Boiler safety',
          fields: [
            { key: 'intro', type: 'instruction', label: 'Isolate first' },
            { key: 'isolated', type: 'yes_no', label: 'Supply isolated', required: true },
            { key: 'reading', type: 'number', label: 'Pressure reading', required: true },
            { key: 'served', type: 'date', label: 'Last served' },
            { key: 'photos', type: 'photo', label: 'Valve photos', required: true, minPhotos: 2 },
          ],
        })
        .expect(201)
    ).body;
    template = (
      await owner.agent
        .post(`/api/v1/checklist-templates/${template.id}/publish`)
        .set(h)
        .send({ version: template.version })
        .expect(200)
    ).body;
    const run = (
      await owner.agent
        .post(`/api/v1/jobs/${job.id}/checklists`)
        .set(h)
        .send({ templateId: template.id, visitId: visit.id })
        .expect(201)
    ).body;

    const clear = await photo(owner.agent, h, job.project.id);
    const blurred = await photo(owner.agent, h, job.project.id);
    // A blur area whose copy the worker has not made yet: the photo must not print.
    await owner.agent
      .post(`/api/v1/media/${blurred}/annotations`)
      .set(h)
      .send({
        baseRevision: null,
        objects: [{ type: 'blur', x: 0.1, y: 0.1, width: 0.5, height: 0.5 }],
        shareable: false,
      })
      .expect(201);

    const answer = (body: object) =>
      owner.agent.post(`/api/v1/checklist-runs/${run.id}/responses`).set(h).send(body).expect(200);
    await answer({ fieldKey: 'isolated', value: true });
    await answer({ fieldKey: 'served', value: '2026-01-15' });
    await answer({ fieldKey: 'photos', mediaIds: [clear, blurred] });
    await owner.agent
      .post(`/api/v1/checklist-runs/${run.id}/exceptions`)
      .set(h)
      .send({ fieldKey: 'reading', reason: 'Gauge broken' })
      .expect(200);
    await tara.agent
      .post(`/api/v1/field/visits/${visit.id}/signatures`)
      .set(h)
      .send({
        ...op(),
        signerName: 'Petra Print',
        signerRole: 'customer',
        purpose: 'Safety checks done',
        statement: 'I confirm the checks above.',
        imagePng: PNG_B64,
      })
      .expect(200);

    // Anyone who can read the job can export; others cannot see it at all.
    const res = await binary(owner.agent.get(`/api/v1/checklist-runs/${run.id}/pdf`).set(h)).expect(
      200,
    );
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="${job.number}-boiler-safety.pdf"`,
    );
    const pdf = res.body as Buffer;
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    // One embedded photo (the clear one) and one signature image.
    expect(pdf.toString('latin1').match(/\/Subtype \/Image/g)?.length).toBeGreaterThanOrEqual(2);

    await binary(tara.agent.get(`/api/v1/checklist-runs/${run.id}/pdf`).set(h)).expect(200);
    await other.agent.get(`/api/v1/checklist-runs/${run.id}/pdf`).set(h).expect(404);
    await owner.agent.get(`/api/v1/checklist-runs/${randomUUID()}/pdf`).set(h).expect(404);

    const audits = await sql.query(
      `select actor_user_id, metadata from audit_events
       where action = 'checklist.exported' and entity_id = $1 order by occurred_at`,
      [run.id],
    );
    expect(audits.rows).toHaveLength(2);
    expect(audits.rows[0]).toMatchObject({
      actor_user_id: owner.userId,
      metadata: {
        jobId: job.id,
        name: 'Boiler safety',
        status: 'open',
        photos: 2,
        withheldPhotos: 1,
        signatures: 1,
      },
    });
  });
});
