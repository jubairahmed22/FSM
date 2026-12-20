import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { SweepsService } from '../src/modules/sweeps/sweeps.service.js';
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
    return { owner, h, job, customer, location };
  }

  it('asks once per completed job, with the organization link, and records who asked', async () => {
    const { owner, h, job, customer } = await setup({ email: 'rae@example.test' });
    const path = `/api/v1/jobs/${job.id}/review-request`;

    expect((await owner.agent.get(path).set(h).expect(200)).body).toEqual({
      request: null,
      blocker: 'job_not_completed',
      scheduledFor: null,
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
        automatic: false,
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

  it('asks automatically a set number of days after completion, only for jobs completed after it was turned on', async () => {
    const { owner, h, job, customer, location } = await setup({ email: 'auto@example.test' });
    const sweeps = app.get(SweepsService);
    const path = `/api/v1/jobs/${job.id}/review-request`;
    const settingsPath = '/api/v1/settings/notifications';

    // A job completed before the setting existed is never asked automatically.
    const earlierJob = (
      await owner.agent
        .post('/api/v1/jobs')
        .set(h)
        .send({
          customerId: customer.id,
          serviceLocationId: location.id,
          title: 'Gate',
        })
        .expect(201)
    ).body;
    await sql.query(
      `update jobs set status = 'completed', status_changed_at = now() - interval '10 days'
        where id = $1`,
      [earlierJob.id],
    );

    // The delay is at most 30 days.
    await owner.agent.put(settingsPath).set(h).send({ reviewRequestDelayDays: 31 }).expect(422);
    const on = await owner.agent
      .put(settingsPath)
      .set(h)
      .send({ reviewUrl: 'https://reviews.example.test/auto', reviewRequestDelayDays: 3 })
      .expect(200);
    expect(on.body.reviewRequestDelayDays).toBe(3);
    const since = (
      await sql.query(
        `select review_requests_auto_since from organization_settings where organization_id = $1`,
        [owner.organizationId],
      )
    ).rows[0].review_requests_auto_since as Date;
    expect(since).toBeInstanceOf(Date);

    // Changing the delay keeps the start date.
    await owner.agent.put(settingsPath).set(h).send({ reviewRequestDelayDays: 2 }).expect(200);
    const kept = (
      await sql.query(
        `select review_requests_auto_since from organization_settings where organization_id = $1`,
        [owner.organizationId],
      )
    ).rows[0].review_requests_auto_since as Date;
    expect(kept.getTime()).toBe(since.getTime());

    await sql.query(
      `update jobs set status = 'completed', status_changed_at = now() + interval '1 second'
        where id = $1`,
      [job.id],
    );
    const pending = (await owner.agent.get(path).set(h).expect(200)).body;
    expect(pending.request).toBeNull();
    expect(pending.blocker).toBeNull();
    const changedAt = (
      await sql.query(`select status_changed_at from jobs where id = $1`, [job.id])
    ).rows[0].status_changed_at as Date;
    expect(new Date(pending.scheduledFor).getTime()).toBe(changedAt.getTime() + 2 * 86_400_000);

    // Not due yet.
    expect((await sweeps.runOnce(owner.organizationId)).reviewRequestsSent).toBe(0);

    // Once the delay has passed, the sweep sends it once.
    await sql.query(
      `update jobs set status_changed_at = now() - interval '2 days 1 minute' where id = $1`,
      [job.id],
    );
    // Keep the completion after the start date.
    await sql.query(
      `update organization_settings set review_requests_auto_since = now() - interval '3 days'
        where organization_id = $1`,
      [owner.organizationId],
    );
    expect((await sweeps.runOnce(owner.organizationId)).reviewRequestsSent).toBe(1);
    expect((await sweeps.runOnce(owner.organizationId)).reviewRequestsSent).toBe(0);

    const sent = (await owner.agent.get(path).set(h).expect(200)).body;
    expect(sent).toMatchObject({
      blocker: 'already_requested',
      scheduledFor: null,
      request: {
        automatic: true,
        requestedBy: null,
        recipientEmail: 'auto@example.test',
        delivery: { status: 'queued' },
      },
    });
    const audit = await sql.query(
      `select actor_type, metadata from audit_events
        where entity_id = $1 and action = 'job.review_requested'`,
      [job.id],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0].actor_type).toBe('system');
    expect(audit.rows[0].metadata).toMatchObject({ automatic: true });

    // The job completed ten days before it was turned on was left alone.
    expect(
      (await owner.agent.get(`/api/v1/jobs/${earlierJob.id}/review-request`).set(h).expect(200))
        .body,
    ).toMatchObject({ request: null, scheduledFor: null });

    // Turning it off clears the start date; nothing more goes out.
    const off = await owner.agent
      .put(settingsPath)
      .set(h)
      .send({ reviewRequestDelayDays: null })
      .expect(200);
    expect(off.body.reviewRequestDelayDays).toBeNull();
    const cleared = await sql.query(
      `select review_requests_auto_since from organization_settings where organization_id = $1`,
      [owner.organizationId],
    );
    expect(cleared.rows[0].review_requests_auto_since).toBeNull();
  });

  it('does not send an automatic request after staff already asked', async () => {
    const { owner, h, job } = await setup({ email: 'manual@example.test' });
    await owner.agent
      .put('/api/v1/settings/notifications')
      .set(h)
      .send({ reviewUrl: 'https://reviews.example.test/m', reviewRequestDelayDays: 0 })
      .expect(200);
    await sql.query(
      `update jobs set status = 'completed', status_changed_at = now() + interval '1 second'
        where id = $1`,
      [job.id],
    );
    await owner.agent.post(`/api/v1/jobs/${job.id}/review-request`).set(h).expect(200);
    await sql.query(`update jobs set status_changed_at = now() where id = $1`, [job.id]);
    await sql.query(
      `update organization_settings set review_requests_auto_since = now() - interval '1 day'
        where organization_id = $1`,
      [owner.organizationId],
    );
    expect((await app.get(SweepsService).runOnce(owner.organizationId)).reviewRequestsSent).toBe(0);
    const rows = await sql.query(`select 1 from review_requests where job_id = $1`, [job.id]);
    expect(rows.rows).toHaveLength(1);
  });
});
