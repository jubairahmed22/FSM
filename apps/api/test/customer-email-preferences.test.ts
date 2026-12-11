import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  emailPreferencesToken,
  readEmailPreferencesToken,
} from '../src/common/email-preferences-token.js';
import { APP_CONFIG, type AppConfig } from '../src/config.js';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[CRM-005] customer service-email preferences', () => {
  let app: INestApplication;
  let sql: pg.Client;
  let secret: string;
  const { ownerWithOrg } = fixtures(
    () => app,
    () => sql,
  );

  beforeAll(async () => {
    app = await createTestApp();
    secret = app.get<AppConfig>(APP_CONFIG).authSecret;
    sql = new pg.Client({ connectionString: inject('databaseUrls').migrator });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.end();
    await app.close();
  });

  const anonymous = () => request(app.getHttpServer());

  it('tokens round-trip and refuse tampering', () => {
    const org = '0190a0a0-0000-7000-8000-000000000001';
    const customer = '0190a0a0-0000-7000-8000-000000000002';
    const token = emailPreferencesToken(secret, org, customer);
    expect(readEmailPreferencesToken(secret, token)).toEqual({
      organizationId: org,
      customerId: customer,
    });
    const flipped = `${token.slice(0, 10)}${token[10] === 'A' ? 'B' : 'A'}${token.slice(11)}`;
    expect(readEmailPreferencesToken(secret, flipped)).toBeNull();
    expect(readEmailPreferencesToken('another-secret-of-at-least-32-chars!!', token)).toBeNull();
    expect(readEmailPreferencesToken(secret, 'not a token')).toBeNull();
  });

  it('records who set the opt-out and when, from staff and from an import', async () => {
    const owner = await ownerWithOrg('Pria Preferences');
    const h = { 'X-Organization-Id': owner.organizationId };
    const fresh = await owner.agent
      .post('/api/v1/customers')
      .set(h)
      .send({ customerType: 'individual', firstName: 'Dee', lastName: 'Fault' })
      .expect(201);
    expect(fresh.body.serviceEmailsChange).toBeNull();

    const optedOut = await owner.agent
      .post('/api/v1/customers')
      .set(h)
      .send({ customerType: 'individual', firstName: 'Nora', lastName: 'No', serviceEmails: false })
      .expect(201);
    expect(optedOut.body.serviceEmailsChange).toMatchObject({
      source: 'staff',
      by: { name: 'Pria Preferences' },
    });

    const changed = await owner.agent
      .patch(`/api/v1/customers/${fresh.body.id}`)
      .set(h)
      .send({ serviceEmails: false, version: fresh.body.version })
      .expect(200);
    expect(changed.body.serviceEmailsChange).toMatchObject({ source: 'staff' });
    // Editing something else keeps the record of the consent change as it was.
    const renamed = await owner.agent
      .patch(`/api/v1/customers/${fresh.body.id}`)
      .set(h)
      .send({ lastName: 'Faulty', version: changed.body.version })
      .expect(200);
    expect(renamed.body.serviceEmailsChange).toEqual(changed.body.serviceEmailsChange);

    const imported = await owner.agent
      .post('/api/v1/customers/import')
      .set(h)
      .send({
        rows: [{ firstName: 'Ivy', lastName: 'Import', serviceEmails: 'no' }],
        createDuplicates: [],
      })
      .expect(200);
    expect(imported.body.created).toHaveLength(1);
    const ivy = await owner.agent
      .get(`/api/v1/customers/${imported.body.created[0].customerId}`)
      .set(h)
      .expect(200);
    expect(ivy.body).toMatchObject({
      serviceEmails: false,
      serviceEmailsChange: { source: 'import' },
    });
  });

  it('the customer turns service emails off from the link, and later receipts respect it', async () => {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const form = await owner.agent.post('/api/v1/request-forms').set(h).send({}).expect(201);
    const submit = (description: string) =>
      anonymous()
        .post(`/api/v1/public/request-forms/${form.body.token}/requests`)
        .send({
          name: 'Una Subscribe',
          email: 'una@example.test',
          addressLine1: '1 High St',
          city: 'Bath',
          description,
        })
        .expect(202);
    await submit('Gutter leak');

    // The receipt carries the link; its token is the credential.
    const queued = await sql.query<{ url: string; customer: string }>(
      `select payload->>'preferencesUrl' as url, m.recipient_customer_id as customer
       from outbox_events o join notification_messages m on m.id = (o.payload->>'messageId')::uuid
       where o.event_type = 'request.acknowledgement_requested' and o.organization_id = $1`,
      [owner.organizationId],
    );
    expect(queued.rows).toHaveLength(1);
    const url = new URL(queued.rows[0]!.url);
    expect(url.pathname).toBe('/portal/email-preferences');
    const token = url.hash.slice(1);

    await anonymous()
      .post('/api/v1/public/email-preferences/view')
      .send({ token })
      .expect(200, { organizationName: 'Acme Heating', serviceEmails: true });
    await anonymous()
      .post('/api/v1/public/email-preferences')
      .send({ token, serviceEmails: false })
      .expect(200, { organizationName: 'Acme Heating', serviceEmails: false });
    // Repeating it changes nothing and records nothing new.
    await anonymous()
      .post('/api/v1/public/email-preferences')
      .send({ token, serviceEmails: false })
      .expect(200);

    const customer = await owner.agent
      .get(`/api/v1/customers/${queued.rows[0]!.customer}`)
      .set(h)
      .expect(200);
    expect(customer.body).toMatchObject({
      serviceEmails: false,
      serviceEmailsChange: { source: 'customer_link', by: null },
    });
    const audit = await sql.query(
      `select metadata from audit_events where entity_id = $1 and action = 'customer.email_preferences_updated'`,
      [queued.rows[0]!.customer],
    );
    expect(audit.rows).toEqual([{ metadata: { source: 'customer_link', serviceEmails: false } }]);

    await submit('Second gutter');
    const list = await owner.agent.get('/api/v1/requests').set(h).expect(200);
    const latest = await owner.agent
      .get(`/api/v1/requests/${list.body.data[0].id}`)
      .set(h)
      .expect(200);
    expect(latest.body.acknowledgement).toMatchObject({
      status: 'suppressed',
      suppressReason: 'opted_out',
    });

    // A forged or foreign token reveals nothing.
    await anonymous()
      .post('/api/v1/public/email-preferences/view')
      .send({
        token: emailPreferencesToken(
          'some-other-secret-that-is-long-enough',
          owner.organizationId,
          queued.rows[0]!.customer,
        ),
      })
      .expect(404);
    await anonymous()
      .post('/api/v1/public/email-preferences/view')
      .send({
        token: emailPreferencesToken(
          secret,
          owner.organizationId,
          '0190a0a0-0000-7000-8000-00000000dead',
        ),
      })
      .expect(404);
  });
});
