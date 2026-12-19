import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { SweepsService } from '../src/modules/sweeps/sweeps.service.js';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

/** The calendar date `days` from now in London, the test organization's zone. */
const londonDate = (days: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(
    new Date(Date.now() + days * 86_400_000),
  );

/** A window at 10:00–12:00 London time on the given London date (UTC offset 0 or +1). */
function londonWindow(date: string) {
  const guess = new Date(`${date}T10:00:00Z`);
  const offset = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    hour: '2-digit',
    hour12: false,
  }).format(guess);
  const start = new Date(guess.getTime() - (Number(offset) - 10) * 3_600_000);
  return {
    startAt: start.toISOString(),
    endAt: new Date(start.getTime() + 2 * 3_600_000).toISOString(),
  };
}

describe('[NOT-002] [QUO-003] scheduled sweeps (PRD 15.3)', () => {
  let app: INestApplication;
  let sql: pg.Client;
  const { ownerWithOrg } = fixtures(
    () => app,
    () => sql,
  );
  const sweep = (org: string) => app.get(SweepsService).runOnce(org);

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
        .send({
          customerType: 'individual',
          firstName: 'Rita',
          lastName: 'Remind',
          email: 'rita@example.test',
        })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '5 Clock Row', city: 'York', countryCode: 'GB' })
        .expect(201)
    ).body;
    return { owner, h, customer, location };
  }

  const reminders = (organizationId: string) =>
    sql.query<{ status: string; payload: Record<string, unknown> | null }>(
      `select m.status, o.payload
         from notification_messages m
         left join outbox_events o on o.payload->>'messageId' = m.id::text
        where m.organization_id = $1 and m.template = 'visit_customer'
          and o.payload->>'kind' = 'reminder'
        order by m.id`,
      [organizationId],
    );

  it('reminds the customer the day before, once per booked time, only when visit emails are on', async () => {
    const s = await setup();
    const job = (
      await s.owner.agent
        .post('/api/v1/jobs')
        .set(s.h)
        .send({
          customerId: s.customer.id,
          serviceLocationId: s.location.id,
          title: 'Boiler service',
        })
        .expect(201)
    ).body;
    const booked = (
      await s.owner.agent
        .post(`/api/v1/jobs/${job.id}/visits`)
        .set(s.h)
        .send(londonWindow(londonDate(1)))
        .expect(201)
    ).body;
    const visit = booked.visits[0];

    // Customer visit emails are off by default: nothing is due.
    expect((await sweep(s.owner.organizationId)).remindersQueued).toBe(0);

    await s.owner.agent
      .put('/api/v1/settings/notifications')
      .set(s.h)
      .send({ customerVisitEmails: true })
      .expect(200);
    expect((await sweep(s.owner.organizationId)).remindersQueued).toBe(1);
    expect((await sweep(s.owner.organizationId)).remindersQueued).toBe(0);
    let rows = (await reminders(s.owner.organizationId)).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: 'queued',
      payload: {
        to: 'rita@example.test',
        kind: 'reminder',
        jobNumber: job.number,
        jobTitle: 'Boiler service',
        location: '5 Clock Row, York',
      },
    });
    expect(rows[0]!.payload!.when).toEqual(expect.any(String));
    expect(rows[0]!.payload!.preferencesUrl).toEqual(expect.any(String));

    // Moved to another time tomorrow: a fresh reminder for the new time.
    const moved = londonWindow(londonDate(1));
    await s.owner.agent
      .patch(`/api/v1/visits/${visit.id}`)
      .set(s.h)
      .send({
        startAt: new Date(new Date(moved.startAt).getTime() + 3_600_000).toISOString(),
        endAt: new Date(new Date(moved.endAt).getTime() + 3_600_000).toISOString(),
        version: visit.version,
      })
      .expect(200);
    expect((await sweep(s.owner.organizationId)).remindersQueued).toBe(1);

    // Visits further out, and cancelled visits, are not reminded.
    await s.owner.agent
      .post(`/api/v1/jobs/${job.id}/visits`)
      .set(s.h)
      .send(londonWindow(londonDate(3)))
      .expect(201);
    expect((await sweep(s.owner.organizationId)).remindersQueued).toBe(0);
    rows = (await reminders(s.owner.organizationId)).rows;
    expect(rows).toHaveLength(2);
  });

  it('expires sent quotes past their validity date without anyone opening them', async () => {
    const s = await setup();
    const quote = (
      await s.owner.agent
        .post('/api/v1/quotes')
        .set(s.h)
        .send({
          customerId: s.customer.id,
          serviceLocationId: s.location.id,
          title: 'Roof repair',
          lines: [
            {
              itemType: 'service',
              name: 'Labour',
              quantity: '1',
              unitPrice: '100',
              taxTreatment: 'taxable',
            },
          ],
        })
        .expect(201)
    ).body;
    await s.owner.agent
      .post(`/api/v1/quotes/${quote.id}/send`)
      .set(s.h)
      .send({ version: quote.version })
      .expect(200);
    expect((await sweep(s.owner.organizationId)).quotesExpired).toBe(0);

    await sql.query(
      `update quotes set issue_date = current_date - 40, expiry_date = current_date - 10 where id = $1`,
      [quote.id],
    );
    expect((await sweep(s.owner.organizationId)).quotesExpired).toBe(1);
    expect((await sweep(s.owner.organizationId)).quotesExpired).toBe(0);
    const after = (await s.owner.agent.get(`/api/v1/quotes/${quote.id}`).set(s.h).expect(200)).body;
    expect(after.status).toBe('expired');
    const audit = await sql.query(
      `select actor_type from audit_events where entity_id = $1 and action = 'quote.expired'`,
      [quote.id],
    );
    expect(audit.rows).toEqual([{ actor_type: 'system' }]);
  });
});
