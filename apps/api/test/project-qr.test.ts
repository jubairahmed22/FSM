import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { qrMatrix } from '../src/modules/projects/qr-label.js';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

const binary = (r: request.Test) =>
  r.buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });

describe('[VIS-026] project QR codes', () => {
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

  it('makes, replaces and turns off a code; scans respect visibility and archive', async () => {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const tech = await owner.addMember('technician', 'Una Unassigned');
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Quinn', lastName: 'Code' })
        .expect(201)
    ).body;
    const project = (
      await owner.agent
        .post('/api/v1/projects')
        .set(h)
        .send({ name: 'Roof survey', customerId: customer.id })
        .expect(201)
    ).body;
    const base = `/api/v1/projects/${project.id}/qr-code`;

    expect((await owner.agent.get(base).set(h).expect(200)).body).toEqual({ qrCode: null });
    await owner.agent.get(`${base}/label`).set(h).expect(409);

    const first = (await owner.agent.post(base).set(h).expect(200)).body.qrCode;
    expect(first.url).toMatch(new RegExp(`/q/${first.token}$`));
    expect(first.token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(first.createdBy.name).toBe('Olive Owner');

    const scanned = await owner.agent.get(`/api/v1/qr-codes/${first.token}`).set(h).expect(200);
    expect(scanned.body).toEqual({
      projectId: project.id,
      projectName: 'Roof survey',
      status: 'active',
      archived: false,
    });

    // A technician without an assignment cannot see the project, so the code reads as unknown.
    await tech.agent.get(base).set(h).expect(404);
    await tech.agent.post(base).set(h).expect(403);
    const hidden = await tech.agent.get(`/api/v1/qr-codes/${first.token}`).set(h).expect(404);
    expect(hidden.body.code).toBe('qr_not_found');

    // Another business never resolves this business's code.
    const stranger = await ownerWithOrg('Sam Stranger');
    const foreign = await stranger.agent
      .get(`/api/v1/qr-codes/${first.token}`)
      .set({ 'X-Organization-Id': stranger.organizationId })
      .expect(404);
    expect(foreign.body.code).toBe('qr_not_found');

    // Replacing turns the printed code off.
    const second = (await owner.agent.post(base).set(h).expect(200)).body.qrCode;
    expect(second.token).not.toBe(first.token);
    const stale = await owner.agent.get(`/api/v1/qr-codes/${first.token}`).set(h).expect(404);
    expect(stale.body.code).toBe('qr_revoked');
    await owner.agent.get(`/api/v1/qr-codes/${second.token}`).set(h).expect(200);

    const label = await binary(owner.agent.get(`${base}/label`).set(h)).expect(200);
    expect(label.headers['content-type']).toContain('application/pdf');
    expect(label.headers['content-disposition']).toContain('roof-survey-qr-code.pdf');
    const pdf = label.body as Buffer;
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(1);

    // Archived projects still resolve, flagged, so the scanner is told before opening; no new codes.
    await owner.agent
      .post(`/api/v1/projects/${project.id}/archive`)
      .set(h)
      .send({ version: project.version })
      .expect(200);
    const archived = await owner.agent.get(`/api/v1/qr-codes/${second.token}`).set(h).expect(200);
    expect(archived.body.archived).toBe(true);
    const refused = await owner.agent.post(base).set(h).expect(409);
    expect(refused.body.code).toBe('project_archived');

    // Turning it off.
    expect((await owner.agent.delete(base).set(h).expect(200)).body).toEqual({ qrCode: null });
    const off = await owner.agent.get(`/api/v1/qr-codes/${second.token}`).set(h).expect(404);
    expect(off.body.code).toBe('qr_revoked');

    const { rows } = await sql.query<{ action: string }>(
      `select action from audit_events where organization_id = $1 and entity_id = $2
         and action like 'project.qr_%' order by id`,
      [owner.organizationId, project.id],
    );
    expect(rows.map((r) => r.action)).toEqual([
      'project.qr_created',
      'project.qr_replaced',
      'project.qr_revoked',
    ]);
  });

  it('encodes the URL as a square QR matrix', () => {
    const m = qrMatrix('http://localhost:3000/q/AAAAAAAAAAAAAAAAAAAAAA');
    expect(m.length).toBeGreaterThanOrEqual(21);
    expect(m.every((row) => row.length === m.length)).toBe(true);
    // The three finder patterns: dark 7×7 corners.
    expect(m[0]![0] && m[0]![m.length - 1] && m[m.length - 1]![0]).toBe(true);
  });
});
