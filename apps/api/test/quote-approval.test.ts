import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[QUO-003] internal approval of quotes above the business approval amount', () => {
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

  async function setThreshold(
    owner: Awaited<ReturnType<typeof ownerWithOrg>>,
    threshold: string | null,
  ) {
    const h = { 'X-Organization-Id': owner.organizationId };
    const current = (await owner.agent.get('/api/v1/settings/business').set(h).expect(200)).body;
    const {
      updatedAt: _u,
      nextDocumentNumbers: _n,
      logoUrl: _l,
      paymentProvider: _p,
      organization,
      ...rest
    } = current;
    const { slug: _s, ...org } = organization;
    const saved = await owner.agent
      .put('/api/v1/settings/business')
      .set(h)
      .send({ ...rest, organization: org, quoteApprovalThreshold: threshold })
      .expect(200);
    expect(saved.body.quoteApprovalThreshold).toBe(threshold);
  }

  /** An owner, a dispatcher and a draft quote for `price` (tax-free) written by the dispatcher. */
  async function setup(price: string, threshold: string | null = '1000') {
    const owner = await ownerWithOrg('Olive Approver');
    const h = { 'X-Organization-Id': owner.organizationId };
    await setThreshold(owner, threshold);
    const dispatcher = await owner.addMember('dispatcher', 'Dee Dispatch');
    const customer = (
      await dispatcher.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Al', lastName: 'Approve' })
        .expect(201)
    ).body;
    const location = (
      await dispatcher.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '2 Gate Rd', city: 'Leeds', countryCode: 'GB' })
        .expect(201)
    ).body;
    const quote = (
      await dispatcher.agent
        .post('/api/v1/quotes')
        .set(h)
        .send({
          customerId: customer.id,
          serviceLocationId: location.id,
          title: 'Boiler replacement',
          lines: [
            {
              itemType: 'service',
              name: 'Boiler',
              quantity: '1',
              unitPrice: price,
              taxTreatment: 'exempt',
            },
          ],
        })
        .expect(201)
    ).body;
    const at = (path = '') => `/api/v1/quotes/${quote.id}${path}`;
    const approvalEmails = async () =>
      (
        await sql.query<{ payload: Record<string, unknown> }>(
          `select payload from outbox_events where aggregate_id = $1 and event_type = 'quote.approval_email_requested'`,
          [quote.id],
        )
      ).rows;
    return { owner, dispatcher, h, quote, at, approvalEmails };
  }

  it('holds a large quote until an approver signs it off, then lets the dispatcher send it', async () => {
    const s = await setup('1500');
    expect(s.quote.internalApproval).toEqual({
      required: true,
      threshold: '1000',
      approved: false,
      approvedBy: null,
      approvedAt: null,
      requestedAt: null,
    });

    const blocked = await s.dispatcher.agent
      .post(s.at('/send'))
      .set(s.h)
      .send({ version: s.quote.version, email: 'al@example.test' })
      .expect(409);
    expect(blocked.body.code).toBe('approval_required');

    // Asking emails the owner (the only approver) and does not count as an edit.
    const asked = (
      await s.dispatcher.agent
        .post(s.at('/internal-approval/request'))
        .set(s.h)
        .send({ version: s.quote.version })
        .expect(200)
    ).body;
    expect(asked.version).toBe(s.quote.version);
    expect(asked.internalApproval.requestedAt).not.toBeNull();
    const emails = await s.approvalEmails();
    expect(emails).toHaveLength(1);
    expect(emails[0]!.payload).toMatchObject({
      to: s.owner.email,
      requesterName: 'Dee Dispatch',
      quoteNumber: s.quote.number,
      title: 'Boiler replacement',
    });
    expect(String(emails[0]!.payload.quoteUrl)).toContain(`/app/quotes/${s.quote.id}`);

    // A dispatcher cannot approve.
    await s.dispatcher.agent
      .post(s.at('/internal-approval'))
      .set(s.h)
      .send({ version: asked.version })
      .expect(403);

    const approved = (
      await s.owner.agent
        .post(s.at('/internal-approval'))
        .set(s.h)
        .send({ version: asked.version })
        .expect(200)
    ).body;
    expect(approved.version).toBe(asked.version + 1);
    expect(approved.internalApproval).toMatchObject({
      required: true,
      approved: true,
      approvedBy: { id: s.owner.userId, name: 'Olive Approver' },
      requestedAt: null,
    });
    expect(approved.internalApproval.approvedAt).not.toBeNull();

    const sent = await s.dispatcher.agent
      .post(s.at('/send'))
      .set(s.h)
      .send({ version: approved.version, email: 'al@example.test' })
      .expect(200);
    expect(sent.body.quote.status).toBe('sent');

    const audit = await sql.query<{ action: string }>(
      `select action from audit_events where entity_id = $1 and action like 'quote.%approv%' order by id`,
      [s.quote.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual([
      'quote.approval_requested',
      'quote.internally_approved',
    ]);
  });

  it('asks again after an edit, because the approval holds for the version approved', async () => {
    const s = await setup('1200');
    const approved = (
      await s.owner.agent
        .post(s.at('/internal-approval'))
        .set(s.h)
        .send({ version: s.quote.version })
        .expect(200)
    ).body;
    const edited = (
      await s.dispatcher.agent
        .patch(s.at())
        .set(s.h)
        .send({
          version: approved.version,
          lines: [
            {
              itemType: 'service',
              name: 'Boiler',
              quantity: '1',
              unitPrice: '1300',
              taxTreatment: 'exempt',
            },
          ],
        })
        .expect(200)
    ).body;
    expect(edited.internalApproval).toMatchObject({ required: true, approved: false });
    const blocked = await s.dispatcher.agent
      .post(s.at('/send'))
      .set(s.h)
      .send({ version: edited.version, email: 'al@example.test' })
      .expect(409);
    expect(blocked.body.code).toBe('approval_required');
  });

  it('lets approvers send directly and leaves quotes below the amount alone', async () => {
    const big = await setup('5000');
    await big.owner.agent
      .post(big.at('/send'))
      .set(big.h)
      .send({ version: big.quote.version, email: 'al@example.test' })
      .expect(200);

    const small = await setup('999.99');
    expect(small.quote.internalApproval).toMatchObject({ required: false, threshold: '1000' });
    const notNeeded = await small.dispatcher.agent
      .post(small.at('/internal-approval/request'))
      .set(small.h)
      .send({ version: small.quote.version })
      .expect(409);
    expect(notNeeded.body.code).toBe('approval_not_needed');
    await small.dispatcher.agent
      .post(small.at('/send'))
      .set(small.h)
      .send({ version: small.quote.version, email: 'al@example.test' })
      .expect(200);

    const off = await setup('5000', null);
    expect(off.quote.internalApproval).toMatchObject({ required: false, threshold: null });
    await off.dispatcher.agent
      .post(off.at('/send'))
      .set(off.h)
      .send({ version: off.quote.version, email: 'al@example.test' })
      .expect(200);
  });

  it('refuses to ask when nobody else can approve', async () => {
    const s = await setup('2000');
    // The owner is the only approver, so the owner asking has nobody to ask.
    const res = await s.owner.agent
      .post(s.at('/internal-approval/request'))
      .set(s.h)
      .send({ version: s.quote.version })
      .expect(409);
    expect(res.body.code).toBe('no_approver');
    expect(await s.approvalEmails()).toHaveLength(0);
  });
});
