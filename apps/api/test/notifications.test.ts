import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

const window = (date: string, time: string, hours: number) => {
  const start = new Date(`${date}T${time}:00Z`);
  return {
    startAt: start.toISOString(),
    endAt: new Date(start.getTime() + hours * 3_600_000).toISOString(),
  };
};

interface MessageRow {
  template: string;
  status: string;
  suppress_reason: string | null;
  recipient_user_id: string | null;
  recipient_customer_id: string | null;
  payload: Record<string, unknown> | null;
}

describe('[NOT-001] [NOT-002] notifications', () => {
  let app: INestApplication;
  let sql: pg.Client;
  const { ownerWithOrg } = fixtures(
    () => app,
    () => sql,
  );
  const anonymous = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp();
    sql = new pg.Client({ connectionString: inject('databaseUrls').migrator });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.end();
    await app.close();
  });

  /** Messages for an organization with the outbox payload that went with each, oldest first. */
  async function messages(organizationId: string, template?: string) {
    const { rows } = await sql.query<MessageRow>(
      `select m.template, m.status, m.suppress_reason, m.recipient_user_id,
              m.recipient_customer_id, o.payload
         from notification_messages m
         left join outbox_events o on o.payload->>'messageId' = m.id::text
        where m.organization_id = $1 and ($2::text is null or m.template = $2)
        order by m.id`,
      [organizationId, template ?? null],
    );
    return rows;
  }

  async function setup() {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({
          customerType: 'individual',
          firstName: 'Nina',
          lastName: 'Notice',
          email: 'nina@example.test',
        })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ label: 'Home', line1: '3 Bell Lane', city: 'York', countryCode: 'GB' })
        .expect(201)
    ).body;
    const job = (
      await owner.agent
        .post('/api/v1/jobs')
        .set(h)
        .send({ customerId: customer.id, serviceLocationId: location.id, title: 'Boiler service' })
        .expect(201)
    ).body;
    return { owner, h, customer, location, job };
  }

  it('[SCH-002] tells the technician, not the person making the change, and respects opt-outs', async () => {
    const s = await setup();
    const tech = await s.owner.addMember('technician', 'Tara Tech');
    const booked = await s.owner.agent
      .post(`/api/v1/jobs/${s.job.id}/visits`)
      .set(s.h)
      .send({ ...window('2027-05-03', '09:00', 2), assigneeIds: [tech.userId, s.owner.userId] })
      .expect(201);
    const visit = booked.body.visits[0];

    let staff = await messages(s.owner.organizationId, 'visit_staff');
    expect(staff).toHaveLength(1);
    expect(staff[0]).toMatchObject({
      status: 'queued',
      recipient_user_id: tech.userId,
      payload: {
        to: tech.email,
        kind: 'scheduled',
        jobNumber: s.job.number,
        jobTitle: 'Boiler service',
        location: '3 Bell Lane, York',
        recipientName: 'Tara Tech',
        // The link opens the visit in the technician app, not the office job page.
        visitUrl: expect.stringMatching(new RegExp(`/field/visits/${visit.id}$`)),
      },
    });
    expect(staff[0]!.payload!.when).toEqual(expect.stringContaining('2027'));
    // Customer visit emails are off until the organization turns them on.
    expect(await messages(s.owner.organizationId, 'visit_customer')).toEqual([]);

    // The technician turns schedule emails off; the next change is logged but not sent.
    const prefs = await tech.agent.get('/api/v1/me/notification-preferences').set(s.h).expect(200);
    expect(prefs.body.preferences).toEqual([
      expect.objectContaining({ category: 'schedule', email: true }),
      expect.objectContaining({ category: 'quote_responses', email: true }),
    ]);
    const off = await tech.agent
      .put('/api/v1/me/notification-preferences')
      .set(s.h)
      .send({ preferences: [{ category: 'schedule', email: false }] })
      .expect(200);
    expect(off.body.preferences[0]).toMatchObject({ category: 'schedule', email: false });

    const moved = await s.owner.agent
      .patch(`/api/v1/visits/${visit.id}`)
      .set(s.h)
      .send({ version: visit.version, ...window('2027-05-04', '13:00', 2) })
      .expect(200);
    staff = await messages(s.owner.organizationId, 'visit_staff');
    expect(staff).toHaveLength(2);
    expect(staff[1]).toMatchObject({
      status: 'suppressed',
      suppress_reason: 'opted_out',
      payload: null,
    });

    // Removing someone tells that person only.
    await tech.agent
      .put('/api/v1/me/notification-preferences')
      .set(s.h)
      .send({ preferences: [{ category: 'schedule', email: true }] })
      .expect(200);
    await s.owner.agent
      .post(`/api/v1/visits/${visit.id}/assignments/${tech.userId}/remove`)
      .set(s.h)
      .expect(200);
    staff = await messages(s.owner.organizationId, 'visit_staff');
    expect(staff[2]).toMatchObject({ status: 'queued', payload: { kind: 'unassigned' } });
    // Off the visit, they can no longer open it, so the email has no link.
    expect(staff[2]!.payload).not.toHaveProperty('visitUrl');

    // In-app alerts (PRD 14.1): every change shows up, including the one whose email was turned
    // off, newest first, and only to the person it was for.
    const alerts = await tech.agent.get('/api/v1/me/alerts').set(s.h).expect(200);
    expect(alerts.body.unread).toBe(3);
    expect(alerts.body.data.map((a: { headline: string }) => a.headline)).toEqual([
      `You were taken off a visit for ${s.job.number} Boiler service.`,
      `A visit for ${s.job.number} Boiler service has moved.`,
      `A visit for ${s.job.number} Boiler service is booked.`,
    ]);
    expect(alerts.body.data[0]).toMatchObject({
      path: null,
      readAt: null,
      template: 'visit_staff',
    });
    expect(alerts.body.data[1].path).toBe(`/field/visits/${visit.id}`);
    const ownerAlerts = await s.owner.agent.get('/api/v1/me/alerts').set(s.h).expect(200);
    expect(ownerAlerts.body).toMatchObject({ data: [], unread: 0 });
    // Someone else's alert ids are ignored; marking one of your own leaves the rest unread.
    await s.owner.agent
      .post('/api/v1/me/alerts/read')
      .set(s.h)
      .send({ ids: [alerts.body.data[2].id] })
      .expect(200, { unread: 0 });
    await tech.agent
      .post('/api/v1/me/alerts/read')
      .set(s.h)
      .send({ ids: [alerts.body.data[2].id] })
      .expect(200, { unread: 2 });
    await tech.agent.post('/api/v1/me/alerts/read').set(s.h).send({}).expect(200, { unread: 0 });
    const read = await tech.agent.get('/api/v1/me/alerts?limit=2').set(s.h).expect(200);
    expect(read.body.unread).toBe(0);
    expect(read.body.data).toHaveLength(2);
    expect(read.body.data.every((a: { readAt: string | null }) => a.readAt !== null)).toBe(true);
    const rest = await tech.agent
      .get(`/api/v1/me/alerts?limit=2&cursor=${read.body.nextCursor}`)
      .set(s.h)
      .expect(200);
    expect(rest.body).toMatchObject({ nextCursor: null });
    expect(rest.body.data).toHaveLength(1);

    // Preferences belong to the member: another member's settings are untouched.
    const ownerPrefs = await s.owner.agent
      .get('/api/v1/me/notification-preferences')
      .set(s.h)
      .expect(200);
    expect(ownerPrefs.body.preferences.every((p: { email: boolean }) => p.email)).toBe(true);
    expect(moved.body.visits[0].startAt).toBe('2027-05-04T13:00:00.000Z');
  });

  it('emails customers about booked visits only when allowed, and honours their consent', async () => {
    const s = await setup();
    const tech = await s.owner.addMember('technician');
    expect(await tech.agent.get('/api/v1/settings/notifications').set(s.h)).toHaveProperty(
      'status',
      403,
    );
    expect(
      (await s.owner.agent.get('/api/v1/settings/notifications').set(s.h).expect(200)).body,
    ).toEqual({
      customerVisitEmails: false,
      customerRequestEmails: true,
      customerPortal: false,
      reviewUrl: null,
      reviewRequestDelayDays: null,
    });
    await s.owner.agent
      .put('/api/v1/settings/notifications')
      .set(s.h)
      .send({ customerVisitEmails: true })
      .expect(200);
    const audit = await sql.query(
      `select metadata from audit_events
        where organization_id = $1 and action = 'notification_settings.updated'`,
      [s.owner.organizationId],
    );
    expect(audit.rows[0].metadata).toMatchObject({ to: { customerVisitEmails: true } });

    // An unscheduled visit says nothing to the customer.
    const draft = await s.owner.agent
      .post(`/api/v1/jobs/${s.job.id}/visits`)
      .set(s.h)
      .send({ startAt: null, endAt: null })
      .expect(201);
    expect(await messages(s.owner.organizationId, 'visit_customer')).toEqual([]);

    const visit = draft.body.visits[0];
    const booked = await s.owner.agent
      .patch(`/api/v1/visits/${visit.id}`)
      .set(s.h)
      .send({ version: visit.version, ...window('2027-05-05', '10:00', 1) })
      .expect(200);
    let customer = await messages(s.owner.organizationId, 'visit_customer');
    expect(customer).toHaveLength(1);
    expect(customer[0]).toMatchObject({
      status: 'queued',
      recipient_customer_id: s.customer.id,
      payload: { to: 'nina@example.test', kind: 'scheduled' },
    });
    expect(customer[0]!.payload).not.toHaveProperty('jobUrl');

    // The customer asks not to get service emails.
    const updated = await s.owner.agent
      .patch(`/api/v1/customers/${s.customer.id}`)
      .set(s.h)
      .send({ version: s.customer.version, serviceEmails: false })
      .expect(200);
    expect(updated.body.serviceEmails).toBe(false);
    await s.owner.agent
      .post(`/api/v1/visits/${visit.id}/cancel`)
      .set(s.h)
      .send({ version: booked.body.visits[0].version, reason: 'Customer away' })
      .expect(200);
    customer = await messages(s.owner.organizationId, 'visit_customer');
    expect(customer[1]).toMatchObject({
      status: 'suppressed',
      suppress_reason: 'opted_out',
      payload: null,
    });
  });

  it('[SCH-002][PRD 17.2] a rescheduled then cancelled visit agrees across calendar, notices and audit', async () => {
    const s = await setup();
    await s.owner.agent
      .put('/api/v1/settings/notifications')
      .set(s.h)
      .send({ customerVisitEmails: true })
      .expect(200);
    const tech = await s.owner.addMember('technician', 'Tara Tech');
    const booked = await s.owner.agent
      .post(`/api/v1/jobs/${s.job.id}/visits`)
      .set(s.h)
      .send({ ...window('2027-06-07', '09:00', 2), assigneeIds: [tech.userId] })
      .expect(201);
    const visit = booked.body.visits[0];
    const moved = await s.owner.agent
      .patch(`/api/v1/visits/${visit.id}`)
      .set(s.h)
      .send({ version: visit.version, ...window('2027-06-08', '14:00', 2) })
      .expect(200);
    const calendar = async () =>
      (
        await s.owner.agent
          .get('/api/v1/schedule?from=2027-06-07T00:00:00Z&to=2027-06-09T00:00:00Z')
          .set(s.h)
          .expect(200)
      ).body.visits.map((v: { id: string; startAt: string; status: string }) => [
        v.id,
        v.startAt,
        v.status,
      ]);
    expect(await calendar()).toEqual([[visit.id, '2027-06-08T14:00:00.000Z', 'scheduled']]);

    await s.owner.agent
      .post(`/api/v1/visits/${visit.id}/cancel`)
      .set(s.h)
      .send({ version: moved.body.visits[0].version, reason: 'Part on back order' })
      .expect(200);
    expect(await calendar()).toEqual([[visit.id, '2027-06-08T14:00:00.000Z', 'cancelled']]);

    // The technician and the customer each hear about every step, in order.
    const kinds = async (template: string) =>
      (await messages(s.owner.organizationId, template)).map((m) => m.payload?.kind);
    expect(await kinds('visit_staff')).toEqual(['scheduled', 'rescheduled', 'cancelled']);
    expect(await kinds('visit_customer')).toEqual(['scheduled', 'rescheduled', 'cancelled']);
    const audit = await sql.query(
      `select action, metadata->>'reason' as reason from audit_events
        where entity_type = 'job' and metadata->>'visitId' = $1 order by occurred_at, id`,
      [visit.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual(
      expect.arrayContaining(['visit.created', 'visit.rescheduled', 'visit.cancelled']),
    );
    expect(audit.rows.find((r) => r.action === 'visit.cancelled')?.reason).toBe(
      'Part on back order',
    );
  });

  it('[JOB-002] internal job instructions stay out of customer emails and invoices unless shareable', async () => {
    const s = await setup();
    await s.owner.agent
      .put('/api/v1/settings/notifications')
      .set(s.h)
      .send({ customerVisitEmails: true })
      .expect(200);
    const secret = 'Gate code 4321; spare key under the mat';
    const job = (
      await s.owner.agent
        .post('/api/v1/jobs')
        .set(s.h)
        .send({
          customerId: s.customer.id,
          serviceLocationId: s.location.id,
          title: 'Radiator repair',
          instructions: secret,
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
        .expect(201)
    ).body;
    expect(job).toMatchObject({ instructions: secret, instructionsShareable: false });

    // The booking email leaves internal instructions out.
    const booked = await s.owner.agent
      .post(`/api/v1/jobs/${job.id}/visits`)
      .set(s.h)
      .send(window('2027-05-05', '10:00', 1))
      .expect(201);
    let customer = await messages(s.owner.organizationId, 'visit_customer');
    expect(customer).toHaveLength(1);
    expect(customer[0]!.payload).not.toHaveProperty('instructions');
    expect(JSON.stringify(customer[0]!.payload)).not.toContain('Gate code');

    // So do the job's invoice, its document and the customer's invoice page.
    const invoice = (
      await s.owner.agent.post(`/api/v1/jobs/${job.id}/invoices`).set(s.h).send({}).expect(201)
    ).body;
    const document = await s.owner.agent
      .get(`/api/v1/invoices/${invoice.id}/document`)
      .set(s.h)
      .expect(200);
    expect(JSON.stringify(document.body)).not.toContain('Gate code');
    const issued = await s.owner.agent
      .post(`/api/v1/invoices/${invoice.id}/issue`)
      .set(s.h)
      .send({ version: invoice.version, email: 'nina@example.test' })
      .expect(200);
    const view = await anonymous()
      .post('/api/v1/public/invoices/view')
      .send({ token: issued.body.customerUrl.split('#')[1] })
      .expect(200);
    expect(JSON.stringify(view.body)).not.toContain('Gate code');
    const invoiceEmail = await sql.query(
      `select payload from outbox_events where aggregate_id = $1 and event_type = 'invoice.email_requested'`,
      [invoice.id],
    );
    expect(JSON.stringify(invoiceEmail.rows[0].payload)).not.toContain('Gate code');

    // Once staff make them shareable, the next booking email includes them.
    const current = (await s.owner.agent.get(`/api/v1/jobs/${job.id}`).set(s.h).expect(200)).body;
    await s.owner.agent
      .patch(`/api/v1/jobs/${job.id}`)
      .set(s.h)
      .send({ version: current.version, instructionsShareable: true })
      .expect(200);
    const visit = booked.body.visits[0];
    await s.owner.agent
      .patch(`/api/v1/visits/${visit.id}`)
      .set(s.h)
      .send({ version: visit.version, ...window('2027-05-06', '10:00', 1) })
      .expect(200);
    customer = await messages(s.owner.organizationId, 'visit_customer');
    expect(customer).toHaveLength(2);
    expect(customer[1]!.payload).toMatchObject({ kind: 'rescheduled', instructions: secret });
  });

  it('tells the quote author how the customer answered', async () => {
    const s = await setup();
    const quote = (
      await s.owner.agent
        .post('/api/v1/quotes')
        .set(s.h)
        .send({
          customerId: s.customer.id,
          serviceLocationId: s.location.id,
          title: 'New radiators',
          lines: [
            {
              itemType: 'service',
              name: 'Fit',
              quantity: '1',
              unitPrice: '100',
              taxTreatment: 'taxable',
            },
          ],
        })
        .expect(201)
    ).body;
    const sent = await s.owner.agent
      .post(`/api/v1/quotes/${quote.id}/send`)
      .set(s.h)
      .send({ version: quote.version, email: 'nina@example.test' })
      .expect(200);
    const token = sent.body.customerUrl.split('#')[1];
    await anonymous()
      .post('/api/v1/public/quotes/respond')
      .send({ token, revision: 1, action: 'approve', name: 'Nina Notice' })
      .expect(200);

    const [quoteEmail] = await messages(s.owner.organizationId, 'quote');
    expect(quoteEmail).toMatchObject({
      status: 'queued',
      recipient_customer_id: s.customer.id,
      payload: { to: 'nina@example.test', quoteNumber: quote.number },
    });
    const [response] = await messages(s.owner.organizationId, 'quote_response');
    expect(response).toMatchObject({
      status: 'queued',
      recipient_user_id: s.owner.userId,
      payload: {
        to: s.owner.email,
        action: 'approved',
        signerName: 'Nina Notice',
        quoteNumber: quote.number,
      },
    });
    expect(String(response!.payload!.quoteUrl)).toMatch(new RegExp(`/app/quotes/${quote.id}$`));
    const alerts = await s.owner.agent.get('/api/v1/me/alerts').set(s.h).expect(200);
    expect(alerts.body.data[0]).toMatchObject({
      template: 'quote_response',
      headline: `Nina Notice approved quote ${quote.number}.`,
      path: `/app/quotes/${quote.id}`,
    });
  });

  it('[NOT-001][PRD 17.2] a failed quote email leaves the quote issued and shows in the log', async () => {
    const s = await setup();
    const quote = (
      await s.owner.agent
        .post('/api/v1/quotes')
        .set(s.h)
        .send({
          customerId: s.customer.id,
          serviceLocationId: s.location.id,
          title: 'Boiler swap',
          lines: [
            {
              itemType: 'service',
              name: 'Fit',
              quantity: '1',
              unitPrice: '100',
              taxTreatment: 'taxable',
            },
          ],
        })
        .expect(201)
    ).body;
    const sent = await s.owner.agent
      .post(`/api/v1/quotes/${quote.id}/send`)
      .set(s.h)
      .send({ version: quote.version, email: 'bounce@example.test' })
      .expect(200);
    const {
      rows: [email],
    } = await sql.query<{ id: string }>(
      `select id from notification_messages where organization_id = $1 and template = 'quote'`,
      [s.owner.organizationId],
    );
    // The worker reports the provider's failure, as its delivery recorder does.
    await sql.query(
      `update notification_messages set status = 'failed', attempts = attempts + 1,
         last_error = 'mailbox [address] unavailable' where id = $1`,
      [email!.id],
    );

    const after = (await s.owner.agent.get(`/api/v1/quotes/${quote.id}`).set(s.h).expect(200)).body;
    expect(after.status).toBe('sent');
    await anonymous()
      .post('/api/v1/public/quotes/view')
      .send({ token: sent.body.customerUrl.split('#')[1] })
      .expect(200);
    const log = await s.owner.agent
      .get('/api/v1/notifications?template=quote')
      .set(s.h)
      .expect(200);
    expect(log.body.data[0]).toMatchObject({
      id: email!.id,
      status: 'failed',
      attempts: 1,
      lastError: 'mailbox [address] unavailable',
    });
  });

  it('lists the delivery log for managers and sends a test email', async () => {
    const s = await setup();
    const tech = await s.owner.addMember('technician');
    await tech.agent.get('/api/v1/notifications').set(s.h).expect(403);
    await tech.agent.post('/api/v1/notifications/test').set(s.h).expect(403);

    const test = await s.owner.agent.post('/api/v1/notifications/test').set(s.h).expect(202);
    expect(test.body).toMatchObject({
      template: 'test',
      status: 'queued',
      recipient: { email: s.owner.email, userId: s.owner.userId, name: 'Olive Owner' },
    });
    const outbox = await sql.query(
      `select event_type, payload from outbox_events where payload->>'messageId' = $1`,
      [test.body.id],
    );
    expect(outbox.rows[0]).toMatchObject({
      event_type: 'notification.test_requested',
      payload: { to: s.owner.email },
    });

    // The technician's invitation is in the log too, newest first.
    const log = await s.owner.agent.get('/api/v1/notifications?limit=1').set(s.h).expect(200);
    expect(log.body.data).toHaveLength(1);
    expect(log.body.data[0].id).toBe(test.body.id);
    const next = await s.owner.agent
      .get(`/api/v1/notifications?limit=10&cursor=${log.body.nextCursor}`)
      .set(s.h)
      .expect(200);
    expect(next.body.data.map((m: { template: string }) => m.template)).toContain('invitation');
    const queued = await s.owner.agent
      .get('/api/v1/notifications?template=invitation')
      .set(s.h)
      .expect(200);
    expect(queued.body.data).toHaveLength(1);
    expect(queued.body.data[0]).toMatchObject({ entity: { type: 'invitation' } });

    // The log cannot be rewritten by the application.
    const runtime = new pg.Client({ connectionString: inject('databaseUrls').app });
    await runtime.connect();
    const tampered = await runtime
      .query(`delete from notification_messages where id = $1`, [test.body.id])
      .catch((e: { code?: string }) => e.code);
    await runtime.end();
    expect(tampered).toBe('42501');
  });
});
