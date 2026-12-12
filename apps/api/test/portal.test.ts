import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[CUS-005] customer portal', () => {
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

  const api = () => request(app.getHttpServer());

  async function setup() {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const { rows } = await sql.query<{ slug: string }>(
      'select slug from organizations where id = $1',
      [owner.organizationId],
    );
    const slug = rows[0]!.slug;
    const customer = async (body: object) =>
      (await owner.agent.post('/api/v1/customers').set(h).send(body).expect(201)).body as {
        id: string;
        version: number;
      };
    const signInEvents = async () =>
      (
        await sql.query<{
          payload: { to: string; links: { customerName: string; url: string }[] };
        }>(
          `select payload from outbox_events
            where organization_id = $1 and event_type = 'portal.sign_in_requested'
            order by occurred_at`,
          [owner.organizationId],
        )
      ).rows.map((r) => r.payload);
    return { owner, h, slug, customer, signInEvents };
  }

  const tokenOf = (url: string) => new URL(url).searchParams.get('token')!;

  it('is off until enabled; links go only to addresses on a record, once, and work once', async () => {
    const s = await setup();
    await api().get(`/api/v1/public/portal/${s.slug}`).expect(404);
    await api()
      .post(`/api/v1/public/portal/${s.slug}/sign-in`)
      .send({ email: 'ann@example.test' })
      .expect(404);

    await s.owner.agent
      .put('/api/v1/settings/notifications')
      .set(s.h)
      .send({ customerPortal: true })
      .expect(200);
    const info = await api().get(`/api/v1/public/portal/${s.slug}`).expect(200);
    expect(info.body).toEqual({ organizationName: 'Acme Heating', logoUrl: null });

    await s.customer({
      customerType: 'individual',
      firstName: 'Ann',
      lastName: 'Archer',
      email: 'ann@example.test',
    });
    const business = await s.customer({ customerType: 'business', companyName: 'Archer Ltd' });
    await s.owner.agent
      .post(`/api/v1/customers/${business.id}/contacts`)
      .set(s.h)
      .send({ name: 'Ann Archer', email: 'Ann@Example.test' })
      .expect(201);
    await s.customer({ customerType: 'individual', firstName: 'Bo', email: 'bo@example.test' });

    // An unknown address gets the same answer and nothing is sent.
    await api()
      .post(`/api/v1/public/portal/${s.slug}/sign-in`)
      .send({ email: 'nobody@example.test' })
      .expect(202, { sent: true });
    expect(await s.signInEvents()).toHaveLength(0);

    await api()
      .post(`/api/v1/public/portal/${s.slug}/sign-in`)
      .send({ email: 'ANN@example.test' })
      .expect(202, { sent: true });
    const [event] = await s.signInEvents();
    expect(event!.to).toBe('ann@example.test');
    expect(event!.links.map((l) => l.customerName)).toEqual(['Ann Archer', 'Archer Ltd']);
    expect(event!.links[0]!.url).toMatch(new RegExp(`/portal/account/${s.slug}/verify\\?token=`));

    const session = await api()
      .post('/api/v1/public/portal/sessions')
      .send({ token: tokenOf(event!.links[0]!.url) })
      .expect(201);
    expect(session.body.organizationSlug).toBe(s.slug);
    // Single use.
    await api()
      .post('/api/v1/public/portal/sessions')
      .send({ token: tokenOf(event!.links[0]!.url) })
      .expect(404);
    await api()
      .post('/api/v1/public/portal/sessions')
      .send({ token: 'x'.repeat(43) })
      .expect(404);

    const overview = await api()
      .post('/api/v1/public/portal/overview')
      .send({ session: session.body.session })
      .expect(200);
    expect(overview.body.customer).toEqual({ name: 'Ann Archer' });
    expect(overview.body.signedInAs).toBe('ann@example.test');

    const audit = await sql.query(
      `select actor_type from audit_events where organization_id = $1 and action = 'portal.signed_in'`,
      [s.owner.organizationId],
    );
    expect(audit.rows).toEqual([{ actor_type: 'customer' }]);

    // Switching the portal off ends access, including links already sent.
    await s.owner.agent
      .put('/api/v1/settings/notifications')
      .set(s.h)
      .send({ customerPortal: false })
      .expect(200);
    await api()
      .post('/api/v1/public/portal/overview')
      .send({ session: session.body.session })
      .expect(401);
    await api()
      .post('/api/v1/public/portal/sessions')
      .send({ token: tokenOf(event!.links[1]!.url) })
      .expect(404);
  });

  it('shows only the signed-in customer’s appointments and history, and ends when access goes', async () => {
    const s = await setup();
    await s.owner.agent
      .put('/api/v1/settings/notifications')
      .set(s.h)
      .send({ customerPortal: true })
      .expect(200);
    const book = async (customerId: string, title: string, hoursAhead: number) => {
      const location = await s.owner.agent
        .post(`/api/v1/customers/${customerId}/locations`)
        .set(s.h)
        .send({ line1: '1 High St', city: 'Leeds', countryCode: 'GB' })
        .expect(201);
      const job = await s.owner.agent
        .post('/api/v1/jobs')
        .set(s.h)
        .send({ customerId, serviceLocationId: location.body.id, title })
        .expect(201);
      const start = new Date(Date.now() + hoursAhead * 3_600_000);
      start.setUTCSeconds(0, 0);
      const booked = await s.owner.agent
        .post(`/api/v1/jobs/${job.body.id}/visits`)
        .set(s.h)
        .send({
          startAt: start.toISOString(),
          endAt: new Date(start.getTime() + 3_600_000).toISOString(),
          assigneeIds: [s.owner.userId],
        })
        .expect(201);
      return booked.body.visits[0].id as string;
    };
    const ann = await s.customer({
      customerType: 'individual',
      firstName: 'Ann',
      email: 'ann@example.test',
    });
    const bo = await s.customer({ customerType: 'individual', firstName: 'Bo' });
    await book(ann.id, 'Boiler service', 48);
    const done = await book(ann.id, 'Leak repair', 1);
    await book(bo.id, 'Someone else’s job', 24);
    for (const action of ['en_route', 'arrive', 'start_work', 'complete']) {
      await s.owner.agent
        .post(`/api/v1/field/visits/${done}/actions`)
        .set(s.h)
        .send({ operationId: crypto.randomUUID(), occurredAt: new Date().toISOString(), action })
        .expect(200);
    }

    await api()
      .post(`/api/v1/public/portal/${s.slug}/sign-in`)
      .send({ email: 'ann@example.test' })
      .expect(202);
    const [event] = await s.signInEvents();
    const session = (
      await api()
        .post('/api/v1/public/portal/sessions')
        .send({ token: tokenOf(event!.links[0]!.url) })
        .expect(201)
    ).body.session as string;
    const overview = (
      await api().post('/api/v1/public/portal/overview').send({ session }).expect(200)
    ).body;
    expect(overview.upcoming.map((v: { job: { title: string } }) => v.job.title)).toEqual([
      'Boiler service',
    ]);
    expect(overview.history.map((v: { job: { title: string } }) => v.job.title)).toEqual([
      'Leak repair',
    ]);
    expect(overview.invoices).toEqual([]);
    expect(JSON.stringify(overview)).not.toContain('Someone else');
    expect(overview.upcoming[0].location.label).toBe('1 High St, Leeds');

    // The address leaves the record: the session ends for good.
    await s.owner.agent
      .patch(`/api/v1/customers/${ann.id}`)
      .set(s.h)
      .send({ email: null, version: ann.version })
      .expect(200);
    await api().post('/api/v1/public/portal/overview').send({ session }).expect(401);

    // Signing out ends a session too.
    await s.owner.agent
      .patch(`/api/v1/customers/${ann.id}`)
      .set(s.h)
      .send({ email: 'ann@example.test', version: ann.version + 1 })
      .expect(200);
    await api()
      .post(`/api/v1/public/portal/${s.slug}/sign-in`)
      .send({ email: 'ann@example.test' })
      .expect(202);
    const second = (await s.signInEvents())[1]!;
    const again = (
      await api()
        .post('/api/v1/public/portal/sessions')
        .send({ token: tokenOf(second.links[0]!.url) })
        .expect(201)
    ).body.session as string;
    await api().post('/api/v1/public/portal/overview').send({ session: again }).expect(200);
    await api().post('/api/v1/public/portal/sign-out').send({ session: again }).expect(204);
    await api().post('/api/v1/public/portal/overview').send({ session: again }).expect(401);
  });
});
