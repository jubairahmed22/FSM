import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[VIS-030] review requests after a completed job, without gating (C.5.9)', () => {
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

  async function setup(customerFields: Record<string, unknown>) {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Rae', lastName: 'View', ...customerFields })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '1 Review Row', city: 'Leeds', countryCode: 'GB' })
        .expect(201)
    ).body;
    const job = (
      await owner.agent
        .post('/api/v1/jobs')
        .set(h)
        .send({ customerId: customer.id, serviceLocationId: location.id, title: 'Fence' })
        .expect(201)
    ).body;
    return { owner, h, job, customer };
  }

  it('asks once per completed job, with the organization link, and records who asked', async () => {
    const { owner, h, job, customer } = await setup({ email: 'rae@example.test' });
    const path = `/api/v1/jobs/${job.id}/review-request`;

    expect((await owner.agent.get(path).set(h).expect(200)).body).toEqual({
      request: null,
      blocker: 'job_not_completed',
    });
    await owner.agent
      .post(path)
      .set(h)
      .expect(409)
      .expect((r) => {
        expect(r.body.code).toBe('job_not_completed');
      });
    await sql.query(`update jobs set status = 'completed' where id = $1`, [job.id]);
    expect((await owner.agent.get(path).set(h).expect(200)).body.blocker).toBe('no_review_link');

    // Only https links are accepted for the review page.
    await owner.agent
      .put('/api/v1/settings/notifications')
      .set(h)
      .send({ reviewUrl: 'http://reviews.example.test/acme' })
      .expect(422);
    const settings = await owner.agent
      .put('/api/v1/settings/notifications')
      .set(h)
      .send({ reviewUrl: 'https://reviews.example.test/acme' })
      .expect(200);
    expect(settings.body.reviewUrl).toBe('https://reviews.example.test/acme');

    // A technician cannot send one, and does not see a job they are not assigned to.
    const tech = await owner.addMember('technician');
    await tech.agent.post(path).set(h).expect(403);
    await tech.agent.get(path).set(h).expect(404);

    const sent = await owner.agent.post(path).set(h).expect(200);
    expect(sent.body).toMatchObject({
      blocker: 'already_requested',
      request: {
        requestedBy: { name: 'Olive Owner' },
        recipientEmail: 'rae@example.test',
        delivery: { status: 'queued', suppressReason: null },
      },
    });
    const outbox = await sql.query(
      `select payload from outbox_events
        where aggregate_id = $1 and event_type = 'review.request_email_requested'`,
      [job.id],
    );
    expect(outbox.rows).toHaveLength(1);
    expect(outbox.rows[0].payload).toMatchObject({
      to: 'rae@example.test',
      customerName: 'Rae View',
      reviewUrl: 'https://reviews.example.test/acme',
    });
    expect(outbox.rows[0].payload.preferencesUrl).toContain('/portal/email-preferences#');

    // Once per job.
    await owner.agent
      .post(path)
      .set(h)
      .expect(409)
      .expect((r) => {
        expect(r.body.code).toBe('already_requested');
      });
    // The delivery shows in the customer's message history for staff who can read jobs.
    const timeline = await owner.agent
      .get(`/api/v1/customers/${customer.id}/timeline`)
      .set(h)
      .expect(200);
    expect(JSON.stringify(timeline.body)).toContain('review_request');
    const audit = await sql.query(
      `select metadata from audit_events where entity_id = $1 and action = 'job.review_requested'`,
      [job.id],
    );
    expect(audit.rows[0].metadata).toMatchObject({ customerId: customer.id, emailed: true });

    // Turning the link off blocks new requests but keeps the record.
    await owner.agent
      .put('/api/v1/settings/notifications')
      .set(h)
      .send({ reviewUrl: null })
      .expect(200);
    expect((await owner.agent.get(path).set(h).expect(200)).body.request.id).toBe(
      sent.body.request.id,
    );
  });

  it('does not email a customer who turned service emails off, or one with no address', async () => {
    const optedOut = await setup({ email: 'quiet@example.test', serviceEmails: false });
    const { owner, h, job } = optedOut;
    await sql.query(`update jobs set status = 'completed' where id = $1`, [job.id]);
    await owner.agent
      .put('/api/v1/settings/notifications')
      .set(h)
      .send({ reviewUrl: 'https://reviews.example.test/quiet' })
      .expect(200);
    const sent = await owner.agent.post(`/api/v1/jobs/${job.id}/review-request`).set(h).expect(200);
    expect(sent.body.request.delivery).toEqual({
      status: 'suppressed',
      suppressReason: 'opted_out',
    });
    const outbox = await sql.query(
      `select 1 from outbox_events
        where aggregate_id = $1 and event_type = 'review.request_email_requested'`,
      [job.id],
    );
    expect(outbox.rows).toHaveLength(0);

    const noEmail = await setup({});
    await sql.query(`update jobs set status = 'completed' where id = $1`, [noEmail.job.id]);
    await noEmail.owner.agent
      .put('/api/v1/settings/notifications')
      .set(noEmail.h)
      .send({ reviewUrl: 'https://reviews.example.test/none' })
      .expect(200);
    const path = `/api/v1/jobs/${noEmail.job.id}/review-request`;
    expect((await noEmail.owner.agent.get(path).set(noEmail.h).expect(200)).body.blocker).toBe(
      'no_customer_email',
    );
    await noEmail.owner.agent.post(path).set(noEmail.h).expect(409);
  });
});
