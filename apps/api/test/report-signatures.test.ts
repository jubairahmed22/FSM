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

describe('[VIS-025] signatures on report revisions', () => {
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
        .send({ customerType: 'individual', firstName: 'Rory', lastName: 'Report' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '7 Gallery Road', city: 'Leeds', countryCode: 'GB' })
        .expect(201)
    ).body;
    const job = (
      await owner.agent
        .post('/api/v1/jobs')
        .set(h)
        .send({
          customerId: customer.id,
          serviceLocationId: location.id,
          title: 'Loft insulation',
          instructions: 'Alarm code 2468; ladder in the garage',
        })
        .expect(201)
    ).body;
    return { owner, h, customer, location, job, projectId: job.project.id as string };
  }

  /** Uploads a photo and marks it processed with a preview, as the worker would. */
  async function photo(agent: Agent, h: Record<string, string>, projectId: string, ready = true) {
    const bytes = Buffer.concat([png, Buffer.from([++seq % 256, seq >> 8])]);
    const session = await agent
      .post(`/api/v1/projects/${projectId}/media/upload-sessions`)
      .set(h)
      .send({
        fileName: `photo-${seq}.png`,
        contentType: 'image/png',
        sizeBytes: bytes.length,
        checksumSha256: sha(bytes),
        capturedAt: '2026-11-02T10:00:00Z',
      });
    expect(session.status, JSON.stringify(session.body)).toBe(201);
    const put = await fetch(session.body.upload.url, {
      method: 'PUT',
      headers: session.body.upload.headers,
      body: bytes,
    });
    expect(put.status).toBe(200);
    const done = await agent.post(`/api/v1/media/${session.body.media.id}/complete`).set(h);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const id = done.body.id as string;
    if (ready) {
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
    return id;
  }

  /** Simulates the worker finishing a render. */
  async function rendered(organizationId: string, reportId: string, revision: number) {
    const body = Buffer.from(`%PDF-1.7\n% report ${reportId} r${revision}\n%%EOF`);
    const key = `organizations/${organizationId}/reports/${reportId}/r${revision}.pdf`;
    await app.get<ObjectStorage>(STORAGE).put(key, body, 'application/pdf');
    await sql.query(
      `update report_revisions set pdf_status = 'ready', pdf_key = $1, pdf_sha256 = $2,
         pdf_size_bytes = $3 where report_id = $4 and revision = $5`,
      [key, sha(body), body.length, reportId, revision],
    );
    return body;
  }

  /** A report with one photo whose revision 1 is rendered (and approved unless asked not to). */
  async function approvedReport(approve = true) {
    const s = await setup();
    const { owner, h } = s;
    const mediaId = await photo(owner.agent, h, s.projectId);
    const report = (
      await owner.agent
        .post(`/api/v1/projects/${s.projectId}/reports`)
        .set(h)
        .send({ template: 'completion', title: 'Loft done', items: [{ kind: 'photo', mediaId }] })
        .expect(201)
    ).body;
    await owner.agent
      .post(`/api/v1/reports/${report.id}/revisions`)
      .set(h)
      .send({ version: report.version })
      .expect(201);
    const pdf = await rendered(owner.organizationId, report.id, 1);
    if (approve) {
      await owner.agent.post(`/api/v1/reports/${report.id}/revisions/1/approve`).set(h).expect(200);
    }
    return { ...s, report, pdf, mediaId };
  }

  const signature = {
    signerName: 'Rory Report',
    signerRole: 'customer',
    intent: 'accept_completion',
    statement: 'I accept the loft insulation as complete.',
    consent: true,
    imagePng: png.toString('base64'),
  };

  it('records signer, intent, consent and the hash of the exact PDF, and keeps the revision', async () => {
    const s = await approvedReport();
    const { owner, h, report } = s;
    const url = `/api/v1/reports/${report.id}/revisions/1`;

    const before = (await owner.agent.get(url).set(h).expect(200)).body;
    expect(before.allowedActions).toEqual(['share', 'sign', 'revoke']);
    expect(before.signatures).toEqual([]);

    // Consent is required, and the image must be a PNG.
    const noConsent = await owner.agent
      .post(`${url}/signatures`)
      .set(h)
      .send({ ...signature, consent: false });
    expect(noConsent.status).toBe(422);
    expect(noConsent.body.errors[0].path).toBe('body.consent');
    const notPng = await owner.agent
      .post(`${url}/signatures`)
      .set(h)
      .send({
        ...signature,
        imagePng: Buffer.from(
          'not an image at all, just words that are long enough to pass the size check',
        ).toString('base64'),
      });
    expect(notPng.status).toBe(422);
    expect(notPng.body.errors[0].code).toBe('invalid_image');

    const signed = await owner.agent
      .post(`${url}/signatures`)
      .set(h)
      .set('User-Agent', 'SigningTablet/1.0')
      .send(signature);
    expect(signed.status, JSON.stringify(signed.body)).toBe(201);
    expect(signed.body.pdfSha256).toBe(sha(s.pdf));
    expect(signed.body.allowedActions).toEqual(['share', 'sign']);
    expect(signed.body.signatures).toEqual([
      expect.objectContaining({ signerName: 'Rory Report', intent: 'accept_completion' }),
    ]);
    const [evidence] = signed.body.signatureEvidence;
    expect(evidence).toMatchObject({
      revision: 1,
      documentSha256: sha(s.pdf),
      signerRole: 'customer',
      statement: 'I accept the loft insulation as complete.',
      imageSha256: sha(png),
      capturedBy: { id: owner.userId },
      userAgent: 'SigningTablet/1.0',
    });
    expect(evidence.consentText).toMatch(/sign this document electronically/);
    expect(evidence.image).toBe(`data:image/png;base64,${png.toString('base64')}`);
    expect(evidence.ipAddress).toBeTruthy();

    // The report lists the signature on the revision; the audit log records it.
    const full = (await owner.agent.get(`/api/v1/reports/${report.id}`).set(h).expect(200)).body;
    expect(full.revisions[0].signatures).toHaveLength(1);
    const audit = await sql.query(
      `select metadata from audit_events where action = 'report.signed' and entity_id = $1`,
      [report.id],
    );
    expect(audit.rows[0].metadata).toMatchObject({
      revision: 1,
      documentSha256: sha(s.pdf),
      intent: 'accept_completion',
    });

    // A signed revision cannot be revoked, through the API or directly in the database.
    const revoke = await owner.agent.post(`${url}/revoke`).set(h).send({ reason: 'Wrong photos' });
    expect(revoke.status).toBe(409);
    expect(revoke.body.code).toBe('revision_signed');
    await expect(
      sql.query(
        `update report_revisions set state = 'revoked', revoked_reason = 'x' where report_id = $1`,
        [report.id],
      ),
    ).rejects.toThrow(/signed and cannot be revoked/);

    // Signatures never change; the application role cannot edit or delete them.
    const runtime = new pg.Client({ connectionString: inject('databaseUrls').app });
    await runtime.connect();
    try {
      await expect(
        runtime.query(`update report_signatures set signer_name = 'Someone else'`),
      ).rejects.toThrow(/permission denied/);
      await expect(runtime.query(`delete from report_signatures`)).rejects.toThrow(
        /permission denied/,
      );
    } finally {
      await runtime.end();
    }

    // A new approved revision supersedes it; the old signature stays with revision 1.
    const draft = (await owner.agent.get(`/api/v1/reports/${report.id}`).set(h).expect(200)).body;
    await owner.agent
      .post(`/api/v1/reports/${report.id}/revisions`)
      .set(h)
      .send({ version: draft.version })
      .expect(201);
    await rendered(owner.organizationId, report.id, 2);
    await owner.agent.post(`/api/v1/reports/${report.id}/revisions/2/approve`).set(h).expect(200);
    const old = (await owner.agent.get(url).set(h).expect(200)).body;
    expect(old.state).toBe('superseded');
    expect(old.allowedActions).toEqual([]);
    expect(old.signatureEvidence).toHaveLength(1);
    const late = await owner.agent.post(`${url}/signatures`).set(h).send(signature);
    expect(late.status).toBe(409);
    expect(late.body.code).toBe('revision_not_signable');
  });

  it('only an approved, rendered revision can be signed, and only by people who see the project', async () => {
    const s = await approvedReport(false);
    const { owner, h, report } = s;
    const url = `/api/v1/reports/${report.id}/revisions/1/signatures`;
    const early = await owner.agent.post(url).set(h).send(signature);
    expect(early.status).toBe(409);
    expect(early.body).toMatchObject({ code: 'revision_not_signable' });
    expect(JSON.stringify(early.body)).toMatch(/Approve this revision/);

    // The database refuses a signature that does not match the approved PDF.
    await owner.agent.post(`/api/v1/reports/${report.id}/revisions/1/approve`).set(h).expect(200);
    await expect(
      sql.query(
        `insert into report_signatures (organization_id, report_id, revision_id, revision,
           document_sha256, signer_name, signer_role, intent, statement, consent_text,
           image_png, image_sha256)
         select organization_id, report_id, id, revision, repeat('0', 64), 'X', 'customer',
           'approve', 'Yes', 'Yes', $2, $3
         from report_revisions where report_id = $1`,
        [report.id, png, sha(png)],
      ),
    ).rejects.toThrow(/only the approved PDF/);

    // A technician who is not on the job does not see the report at all.
    const tech = await owner.addMember('technician', 'Tia Tech');
    const hidden = await tech.agent.post(url).set(h).send(signature);
    expect(hidden.status).toBe(404);
  });

  it('a customer signs remotely through a link that asks for it, once, with the link’s intent', async () => {
    const s = await approvedReport();
    const { owner, h, report } = s;
    const pub = (path: string, body: object) =>
      request(app.getHttpServer()).post(`/api/v1/public/shares/${path}`).send(body);
    const share = async (extra: object) =>
      (
        await owner.agent
          .post(`/api/v1/projects/${s.projectId}/share-links`)
          .set(h)
          .send({
            kind: 'report',
            reportId: report.id,
            revision: 1,
            title: 'Your report',
            ...extra,
          })
          .expect(201)
      ).body as { link: { id: string; signatureIntent: string | null }; url: string };
    const plain = await share({});
    const asking = await share({ signatureIntent: 'approve', passcode: 'sign-here-1' });
    expect(asking.link.signatureIntent).toBe('approve');
    const token = (url: string) => url.split('#')[1]!;
    const remote = {
      signerName: 'Rory Report',
      consent: true,
      imagePng: png.toString('base64'),
    };

    // A link that does not ask shows no signature box and refuses one.
    expect((await pub('view', { token: token(plain.url) }).expect(200)).body.signature).toBeNull();
    const refused = await pub('sign', { token: token(plain.url), ...remote }).expect(409);
    expect(refused.body.code).toBe('signature_not_requested');

    // The asking link needs its passcode, then shows the statement and consent.
    await pub('sign', { token: token(asking.url), ...remote }).expect(403);
    const shown = (
      await pub('view', { token: token(asking.url), passcode: 'sign-here-1' }).expect(200)
    ).body.signature;
    expect(shown).toMatchObject({
      intent: 'approve',
      statement: 'I have reviewed this report and approve it.',
      open: true,
      signed: null,
    });
    const noConsent = await pub('sign', {
      token: token(asking.url),
      passcode: 'sign-here-1',
      ...remote,
      consent: false,
    }).expect(422);
    expect(noConsent.body.errors[0].path).toBe('body.consent');

    const signed = await pub('sign', {
      token: token(asking.url),
      passcode: 'sign-here-1',
      ...remote,
    })
      .set('User-Agent', 'CustomerPhone/2.0')
      .expect(200);
    expect(signed.body.signature.signed).toMatchObject({ signerName: 'Rory Report' });
    const again = await pub('sign', {
      token: token(asking.url),
      passcode: 'sign-here-1',
      ...remote,
    }).expect(409);
    expect(again.body.code).toBe('already_signed');

    // Staff see it as a remote customer signature on the exact PDF, with the link named.
    const revision = (
      await owner.agent.get(`/api/v1/reports/${report.id}/revisions/1`).set(h).expect(200)
    ).body;
    expect(revision.signatureEvidence).toEqual([
      expect.objectContaining({
        signerName: 'Rory Report',
        signerRole: 'customer',
        intent: 'approve',
        documentSha256: sha(s.pdf),
        capturedBy: null,
        shareLink: { id: asking.link.id, title: 'Your report' },
        userAgent: 'CustomerPhone/2.0',
      }),
    ]);
    const link = (await owner.agent.get(`/api/v1/share-links/${asking.link.id}`).set(h).expect(200))
      .body;
    expect(link.signedBy).toMatchObject({ name: 'Rory Report' });
    expect(link.access.map((a: { outcome: string }) => a.outcome)).toContain('signed');
    const audit = await sql.query(
      `select actor_type, metadata from audit_events where action = 'report.signed' and entity_id = $1`,
      [report.id],
    );
    expect(audit.rows[0]).toMatchObject({
      actor_type: 'customer',
      metadata: { shareLinkId: asking.link.id, documentSha256: sha(s.pdf) },
    });

    // Once a newer revision is approved, an unsigned asking link can no longer be signed.
    const second = await share({ signatureIntent: 'acknowledge' });
    const draft = (await owner.agent.get(`/api/v1/reports/${report.id}`).set(h).expect(200)).body;
    await owner.agent
      .post(`/api/v1/reports/${report.id}/revisions`)
      .set(h)
      .send({ version: draft.version })
      .expect(201);
    await rendered(owner.organizationId, report.id, 2);
    await owner.agent.post(`/api/v1/reports/${report.id}/revisions/2/approve`).set(h).expect(200);
    expect((await pub('view', { token: token(second.url) }).expect(200)).body.signature.open).toBe(
      false,
    );
    const late = await pub('sign', { token: token(second.url), ...remote }).expect(409);
    expect(late.body.code).toBe('revision_replaced');

    // Gallery links cannot ask for a signature.
    const gallery = await owner.agent
      .post(`/api/v1/projects/${s.projectId}/share-links`)
      .set(h)
      .send({
        kind: 'gallery',
        title: 'Photos',
        items: [{ mediaId: s.mediaId }],
        signatureIntent: 'approve',
      })
      .expect(201);
    expect(gallery.body.link.signatureIntent).toBeNull();
  });
});
