import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[QUO-003][QUO-004][CUS-001] sending quotes and customer responses', () => {
  let app: INestApplication;
  let sql: pg.Client;
  const { ownerWithOrg } = fixtures(
    () => app,
    () => sql,
  );
  const anonymous = () => request(app.getHttpServer());
  const tokenOf = (url: string) => url.split('#')[1]!;

  beforeAll(async () => {
    app = await createTestApp();
    sql = new pg.Client({ connectionString: inject('databaseUrls').migrator });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.end();
    await app.close();
  });

  async function draft(lines: object[] = [{ name: 'Labour', unitPrice: '100' }]) {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Sam', lastName: 'Sender' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '1 Send St', city: 'Bath', countryCode: 'GB' })
        .expect(201)
    ).body;
    const item = (
      await owner.agent
        .post('/api/v1/catalog/items')
        .set(h)
        .send({
          itemType: 'service',
          name: 'Inspection',
          unitPrice: '50',
          internalCost: '12.34',
          taxTreatment: 'taxable',
        })
        .expect(201)
    ).body;
    const quote = (
      await owner.agent
        .post('/api/v1/quotes')
        .set(h)
        .send({
          customerId: customer.id,
          serviceLocationId: location.id,
          title: 'Bathroom refit',
          internalNotes: 'SECRET-MARGIN-NOTE',
          lines: lines.map((l) => ({
            itemType: 'service',
            quantity: '1',
            taxTreatment: 'taxable',
            ...l,
          })),
        })
        .expect(201)
    ).body;
    const at = (path = '') => `/api/v1/quotes/${quote.id}${path}`;
    return { owner, h, quote, item, at };
  }

  it('[CAT-003] issues an immutable revision that matches the preview and hides internal data', async () => {
    const s = await draft();
    const withCatalog = await s.owner.agent
      .patch(s.at())
      .set(s.h)
      .send({
        version: s.quote.version,
        lines: [
          {
            catalogItemId: s.item.id,
            itemType: 'service',
            name: 'Inspection',
            quantity: '1',
            unitPrice: '50',
            taxTreatment: 'taxable',
          },
        ],
      })
      .expect(200);
    const preview = (await s.owner.agent.get(s.at('/preview')).set(s.h).expect(200)).body;
    expect(preview.revision).toBeNull();

    const sent = await s.owner.agent
      .post(s.at('/send'))
      .set(s.h)
      .send({ version: withCatalog.body.version, email: 'Sam@Example.test' })
      .expect(200);
    expect(sent.body).toMatchObject({
      emailed: true,
      quote: { status: 'sent', issuedRevision: 1, link: { lastUsedAt: null } },
    });
    expect(sent.body.customerUrl).toMatch(/\/portal\/quote#[\w-]{43}$/);

    const issued = (await s.owner.agent.get(s.at('/revisions/1')).set(s.h).expect(200)).body;
    expect(issued).toEqual({ ...preview, revision: 1 });
    const raw = JSON.stringify(issued);
    expect(raw).not.toContain('SECRET-MARGIN-NOTE');
    expect(raw).not.toContain('12.34');

    const outbox = await sql.query(
      `select payload from outbox_events where aggregate_id = $1 and event_type = 'quote.email_requested'`,
      [s.quote.id],
    );
    expect(outbox.rows[0].payload).toMatchObject({ to: 'sam@example.test', quoteNumber: 'Q-0001' });

    // Sent quotes are frozen; changes go through a revision.
    const locked = await s.owner.agent
      .patch(s.at())
      .set(s.h)
      .send({ version: sent.body.quote.version, title: 'x' })
      .expect(409);
    expect(locked.body.code).toBe('quote_not_editable');

    const runtime = new pg.Client({ connectionString: inject('databaseUrls').app });
    await runtime.connect();
    const tampered = await runtime
      .query(`update quote_revisions set total_minor = 0 where quote_id = $1`, [s.quote.id])
      .catch((e: { code?: string }) => e.code);
    await runtime.end();
    expect(tampered).toBe('42501');
  });

  it('refuses empty quotes and members without quote.send', async () => {
    const s = await draft([]);
    const empty = await s.owner.agent
      .post(s.at('/send'))
      .set(s.h)
      .send({ version: s.quote.version })
      .expect(422);
    expect(empty.body.errors[0].code).toBe('quote_empty');
    const finance = await s.owner.addMember('finance');
    await finance.agent.post(s.at('/send')).set(s.h).send({ version: s.quote.version }).expect(403);
  });

  it('[CUS-001][QUO-005][PRD 17.2] lets the customer approve only the current revision, which becomes the job once', async () => {
    const s = await draft();
    let quote = s.quote;
    const first = await s.owner.agent
      .post(s.at('/send'))
      .set(s.h)
      .send({ version: quote.version })
      .expect(200);
    expect(first.body.emailed).toBe(false);
    const oldToken = tokenOf(first.body.customerUrl);

    const view = await anonymous()
      .post('/api/v1/public/quotes/view')
      .send({ token: oldToken })
      .expect(200);
    expect(view.body).toMatchObject({
      status: 'sent',
      allowedResponses: ['approve', 'request_changes', 'decline'],
      response: null,
      document: { revision: 1, number: 'Q-0001', totals: { total: '100.00' } },
    });
    expect(JSON.stringify(view.body)).not.toContain('SECRET-MARGIN-NOTE');
    await anonymous().post('/api/v1/public/quotes/view').send({ token: oldToken }).expect(200);
    quote = (await s.owner.agent.get(s.at()).set(s.h).expect(200)).body;
    expect(quote.firstViewedAt).not.toBeNull();
    expect(quote.status).toBe('sent'); // C-4: viewing is not a status.

    const changes = await anonymous()
      .post('/api/v1/public/quotes/respond')
      .send({ token: oldToken, revision: 1, action: 'request_changes', name: 'Sam' })
      .expect(422);
    expect(changes.body.errors[0].path).toBe('body.comment');
    const requested = await anonymous()
      .post('/api/v1/public/quotes/respond')
      .send({
        token: oldToken,
        revision: 1,
        action: 'request_changes',
        name: 'Sam',
        comment: 'Cheaper tiles',
      })
      .expect(200);
    expect(requested.body).toMatchObject({
      status: 'changes_requested',
      allowedResponses: ['decline'],
      response: { action: 'changes_requested', comment: 'Cheaper tiles', revision: 1 },
    });

    quote = (await s.owner.agent.get(s.at()).set(s.h)).body;
    quote = (
      await s.owner.agent
        .post(s.at('/revise'))
        .set(s.h)
        .send({ version: quote.version })
        .expect(200)
    ).body;
    expect(quote.status).toBe('draft');
    const revising = await anonymous()
      .post('/api/v1/public/quotes/view')
      .send({ token: oldToken })
      .expect(200);
    expect(revising.body).toMatchObject({ status: 'being_revised', allowedResponses: [] });

    quote = (
      await s.owner.agent
        .patch(s.at())
        .set(s.h)
        .send({
          version: quote.version,
          lines: [
            {
              itemType: 'service',
              name: 'Labour',
              quantity: '1',
              unitPrice: '80',
              taxTreatment: 'taxable',
            },
          ],
        })
        .expect(200)
    ).body;
    const second = await s.owner.agent
      .post(s.at('/send'))
      .set(s.h)
      .send({ version: quote.version })
      .expect(200);
    const token = tokenOf(second.body.customerUrl);
    await anonymous().post('/api/v1/public/quotes/view').send({ token: oldToken }).expect(404);

    const stale = await anonymous()
      .post('/api/v1/public/quotes/respond')
      .send({ token, revision: 1, action: 'approve', name: 'Sam Sender' })
      .expect(409);
    expect(stale.body.code).toBe('revision_superseded');
    const approved = await anonymous()
      .post('/api/v1/public/quotes/respond')
      .set('User-Agent', 'QuoteTest/1.0')
      .send({ token, revision: 2, action: 'approve', name: 'Sam Sender' })
      .expect(200);
    expect(approved.body).toMatchObject({
      status: 'approved',
      allowedResponses: [],
      document: { revision: 2, totals: { total: '80.00' } },
      response: { action: 'approved', signerName: 'Sam Sender', revision: 2 },
    });
    const again = await anonymous()
      .post('/api/v1/public/quotes/respond')
      .send({ token, revision: 2, action: 'decline', name: 'Sam' })
      .expect(409);
    expect(again.body.code).toBe('quote_not_open');

    const stored = await sql.query(
      `select revision, action, user_agent from quote_responses where quote_id = $1 order by id`,
      [s.quote.id],
    );
    expect(stored.rows).toEqual([
      { revision: 1, action: 'changes_requested', user_agent: null },
      { revision: 2, action: 'approved', user_agent: 'QuoteTest/1.0' },
    ]);
    const audit = await sql.query(
      `select action, actor_type from audit_events where entity_id = $1 order by id`,
      [s.quote.id],
    );
    expect(audit.rows.map((r) => `${r.actor_type}:${r.action}`)).toEqual([
      'user:quote.created',
      'user:quote.sent',
      'customer:quote.viewed',
      'customer:quote.changes_requested',
      'user:quote.revised',
      'user:quote.updated',
      'user:quote.sent',
      'customer:quote.approved',
    ]);
    const revisions = (await s.owner.agent.get(s.at('/revisions')).set(s.h).expect(200)).body;
    expect(
      revisions.data.map((r: { revision: number; total: string }) => [r.revision, r.total]),
    ).toEqual([
      [2, '80.00'],
      [1, '100.00'],
    ]);

    // The job is made exactly once, from the approved revision 2.
    const current = (await s.owner.agent.get(s.at()).set(s.h).expect(200)).body;
    const convert = () =>
      s.owner.agent.post(s.at('/convert-to-job')).set(s.h).send({ version: current.version });
    const [a, b] = await Promise.all([convert(), convert()]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    const job = (a.status === 201 ? a : b).body;
    expect(job).toMatchObject({
      quote: { id: s.quote.id, revision: 2 },
      totals: { total: '80.00' },
      lines: [{ name: 'Labour', lineTotal: '80.00' }],
    });
    const jobs = await sql.query(`select count(*)::int as n from jobs where quote_id = $1`, [
      s.quote.id,
    ]);
    expect(jobs.rows[0].n).toBe(1);
  });

  it('[CUS-001] revokes, replaces and expires links', async () => {
    const s = await draft();
    const sent = await s.owner.agent
      .post(s.at('/send'))
      .set(s.h)
      .send({ version: s.quote.version })
      .expect(200);
    const token = tokenOf(sent.body.customerUrl);
    const revoked = await s.owner.agent.post(s.at('/link/revoke')).set(s.h).expect(200);
    expect(revoked.body.link).toBeNull();
    const gone = await anonymous().post('/api/v1/public/quotes/view').send({ token }).expect(404);
    expect(gone.body.code).toBe('link_not_found');

    const shared = await s.owner.agent.post(s.at('/share')).set(s.h).send({}).expect(200);
    const fresh = tokenOf(shared.body.customerUrl);
    await anonymous().post('/api/v1/public/quotes/view').send({ token: fresh }).expect(200);

    await sql.query(
      `update quotes set issue_date = current_date - 40, expiry_date = current_date - 10 where id = $1`,
      [s.quote.id],
    );
    const expired = await anonymous()
      .post('/api/v1/public/quotes/view')
      .send({ token: fresh })
      .expect(200);
    expect(expired.body).toMatchObject({ status: 'expired', allowedResponses: [] });
    const quote = (await s.owner.agent.get(s.at()).set(s.h)).body;
    expect(quote.status).toBe('expired');
    // Expired quotes are revised and reissued (PRD 7.2).
    await s.owner.agent.post(s.at('/revise')).set(s.h).send({ version: quote.version }).expect(200);

    const voided = (await s.owner.agent.get(s.at()).set(s.h)).body;
    await s.owner.agent
      .post(s.at('/void'))
      .set(s.h)
      .send({ version: voided.version, reason: 'Lost' })
      .expect(200);
    await anonymous().post('/api/v1/public/quotes/view').send({ token: fresh }).expect(404);
    await s.owner.agent.post(s.at('/share')).set(s.h).send({}).expect(409);
  });

  it('[CUS-001] keeps tokens out of other organizations and rejects junk', async () => {
    await anonymous()
      .post('/api/v1/public/quotes/view')
      .send({ token: 'x'.repeat(43) })
      .expect(404);
    await anonymous().post('/api/v1/public/quotes/view').send({ token: 'short' }).expect(422);
  });

  it('renders preview, revision and customer PDFs', async () => {
    const s = await draft();
    const binary = (r: request.Test) =>
      r.buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    const preview = await binary(s.owner.agent.get(s.at('/preview/pdf')).set(s.h)).expect(200);
    expect(preview.headers['content-type']).toBe('application/pdf');
    expect(preview.headers['content-disposition']).toMatch(/-preview\.pdf"$/);
    expect((preview.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

    await s.owner.agent.get(s.at('/revisions/1/pdf')).set(s.h).expect(404);
    const sent = await s.owner.agent
      .post(s.at('/send'))
      .set(s.h)
      .send({ version: s.quote.version, email: null })
      .expect(200);
    const revision = await binary(s.owner.agent.get(s.at('/revisions/1/pdf')).set(s.h)).expect(200);
    expect(revision.headers['content-disposition']).toMatch(/-r1\.pdf"$/);
    expect(revision.headers['cache-control']).toContain('no-store');
    expect((revision.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

    const token = tokenOf(sent.body.customerUrl);
    const customer = await binary(
      anonymous().post('/api/v1/public/quotes/pdf').send({ token }),
    ).expect(200);
    expect((customer.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    await anonymous()
      .post('/api/v1/public/quotes/pdf')
      .send({ token: 'x'.repeat(43) })
      .expect(404);
  });
});
