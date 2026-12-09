import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures, unique, type Agent } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[CRM-001..004] customers, contacts and service locations', () => {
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

  const as = (agent: Agent, orgId: string) => ({
    get: (url: string) => agent.get(`/api/v1${url}`).set('X-Organization-Id', orgId),
    post: (url: string, body: object = {}) =>
      agent.post(`/api/v1${url}`).set('X-Organization-Id', orgId).send(body),
    patch: (url: string, body: object) =>
      agent.patch(`/api/v1${url}`).set('X-Organization-Id', orgId).send(body),
    delete: (url: string) => agent.delete(`/api/v1${url}`).set('X-Organization-Id', orgId),
  });

  async function setup() {
    const owner = await ownerWithOrg();
    return { owner, api: as(owner.agent, owner.organizationId) };
  }

  it('creates an individual with a first location in the organization time zone', async () => {
    const { api, owner } = await setup();
    const res = await api
      .post('/customers', {
        customerType: 'individual',
        firstName: 'Ada',
        lastName: 'Lovelace',
        email: 'Ada@Example.test',
        phone: '+44 20 7946 0000',
        tags: ['VIP', 'vip', 'boiler'],
        internalNotes: 'Prefers mornings',
        location: {
          line1: '12 St James Sq',
          city: 'London',
          countryCode: 'GB',
          latitude: 51.5,
          longitude: -0.13,
        },
      })
      .expect(201);
    expect(res.body).toMatchObject({
      displayName: 'Ada Lovelace',
      email: 'ada@example.test',
      tags: ['boiler', 'vip'],
      status: 'active',
      version: 1,
      locations: [
        expect.objectContaining({
          city: 'London',
          timezone: 'Europe/London',
          latitude: 51.5,
          status: 'active',
        }),
      ],
    });
    const audit = await sql.query(
      `select action from audit_events where organization_id = $1 and (entity_id = $2::uuid or metadata->>'customerId' = $2::text) order by id`,
      [owner.organizationId, res.body.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual(['location.created', 'customer.created']);
  });

  it('validates required names and contact formats field by field', async () => {
    const { api } = await setup();
    const res = await api
      .post('/customers', { customerType: 'business', email: 'nope', phone: '12' })
      .expect(422);
    expect((res.body.errors as { path: string }[]).map((e) => e.path).sort()).toEqual(
      ['body.companyName', 'body.email', 'body.phone'].sort(),
    );
  });

  it('warns about likely duplicates and records a deliberate override', async () => {
    const { api, owner } = await setup();
    const first = await api
      .post('/customers', {
        customerType: 'business',
        companyName: 'Acme Ltd',
        phone: '+1 555 010 2000',
      })
      .expect(201);
    const dup = await api
      .post('/customers', {
        customerType: 'business',
        companyName: 'ACME',
        phone: '(1) 555-010-2000',
      })
      .expect(409);
    expect(dup.body.code).toBe('possible_duplicate');
    expect(dup.body.duplicates).toEqual([
      expect.objectContaining({ id: first.body.id, displayName: 'Acme Ltd' }),
    ]);

    const live = await api.get('/customers/duplicates?phone=15550102000').expect(200);
    expect(live.body.data.map((c: { id: string }) => c.id)).toEqual([first.body.id]);

    const created = await api
      .post('/customers', {
        customerType: 'business',
        companyName: 'ACME',
        phone: '(1) 555-010-2000',
        duplicateOverride: { reason: 'Separate franchise, same switchboard' },
      })
      .expect(201);
    const audit = await sql.query(
      `select metadata from audit_events where organization_id = $1 and entity_id = $2 and action = 'customer.created'`,
      [owner.organizationId, created.body.id],
    );
    expect(audit.rows[0].metadata.duplicateOverride).toEqual({
      reason: 'Separate franchise, same switchboard',
      matchedCustomerIds: [first.body.id],
    });
  });

  it('updates with optimistic concurrency and audits changed fields', async () => {
    const { api } = await setup();
    const c = await api
      .post('/customers', { customerType: 'individual', firstName: 'Bo' })
      .expect(201);
    const updated = await api
      .patch(`/customers/${c.body.id}`, { version: 1, lastName: 'Diddley', tags: ['music'] })
      .expect(200);
    expect(updated.body).toMatchObject({ displayName: 'Bo Diddley', tags: ['music'], version: 2 });
    const stale = await api
      .patch(`/customers/${c.body.id}`, { version: 1, firstName: 'X' })
      .expect(409);
    expect(stale.body.code).toBe('edit_conflict');
    // Clearing every name of an individual is rejected.
    await api
      .patch(`/customers/${c.body.id}`, { version: 2, firstName: '', lastName: '' })
      .expect(422);

    const timeline = await api.get(`/customers/${c.body.id}/timeline`).expect(200);
    const updateEvent = timeline.body.data.find(
      (e: { body: string }) => e.body === 'customer.updated',
    );
    expect(updateEvent.metadata.changed.sort()).toEqual(['displayName', 'lastName', 'tags']);
  });

  it('manages contacts with a single primary and locations with versioned edits', async () => {
    const { api } = await setup();
    const c = await api
      .post('/customers', { customerType: 'business', companyName: 'Prop Mgmt' })
      .expect(201);
    const a = await api
      .post(`/customers/${c.body.id}/contacts`, { name: 'Ann', isPrimary: true })
      .expect(201);
    const b = await api
      .post(`/customers/${c.body.id}/contacts`, { name: 'Ben', isPrimary: true })
      .expect(201);
    expect(b.body.isPrimary).toBe(true);
    let detail = await api.get(`/customers/${c.body.id}`).expect(200);
    expect(
      detail.body.contacts.map((x: { name: string; isPrimary: boolean }) => [x.name, x.isPrimary]),
    ).toEqual([
      ['Ben', true],
      ['Ann', false],
    ]);
    await api
      .patch(`/customers/${c.body.id}/contacts/${a.body.id}`, { jobTitle: 'Manager' })
      .expect(200);
    await api.delete(`/customers/${c.body.id}/contacts/${a.body.id}`).expect(204);

    const loc = await api
      .post(`/customers/${c.body.id}/locations`, {
        name: 'Tower A',
        line1: '1 Main St',
        city: 'Chicago',
        countryCode: 'US',
        timezone: 'America/Chicago',
        accessInstructions: 'Gate code 1234',
      })
      .expect(201);
    await api
      .post(`/customers/${c.body.id}/locations`, {
        line1: '2 Main St',
        city: 'Chicago',
        countryCode: 'US',
        latitude: 41,
      })
      .expect(422);
    const deactivated = await api
      .patch(`/locations/${loc.body.id}`, { version: 1, status: 'inactive' })
      .expect(200);
    expect(deactivated.body).toMatchObject({
      status: 'inactive',
      version: 2,
      accessInstructions: 'Gate code 1234',
    });
    await api.patch(`/locations/${loc.body.id}`, { version: 1, city: 'Evanston' }).expect(409);
    detail = await api.get(`/customers/${c.body.id}`).expect(200);
    expect(detail.body.contacts).toHaveLength(1);
    expect(detail.body.locations[0].status).toBe('inactive');

    const timeline = await api.get(`/customers/${c.body.id}/timeline`).expect(200);
    expect(timeline.body.data.map((e: { body: string }) => e.body)).toEqual(
      expect.arrayContaining([
        'customer.contact_added',
        'customer.contact_removed',
        'location.created',
        'location.deactivated',
      ]),
    );
  });

  it('lists with search, filters, sort and stable cursor pages', async () => {
    const { api } = await setup();
    const names = ['Delta Air', 'alpha builders', 'Charlie Co', 'Bravo Inc', 'Echo Ltd'];
    for (const [i, name] of names.entries()) {
      await api
        .post('/customers', {
          customerType: 'business',
          companyName: name,
          email: `${name.split(' ')[0]!.toLowerCase()}@list.test`,
          phone: `+1 312 555 01${i}0`,
          tags: i % 2 === 0 ? ['commercial'] : [],
        })
        .expect(201);
    }
    const archived = await api
      .post('/customers', { customerType: 'business', companyName: 'Foxtrot' })
      .expect(201);
    await api.post(`/customers/${archived.body.id}/archive`).expect(200);

    const page1 = await api.get('/customers?limit=2').expect(200);
    const page2 = await api.get(`/customers?limit=2&cursor=${page1.body.nextCursor}`).expect(200);
    const page3 = await api.get(`/customers?limit=2&cursor=${page2.body.nextCursor}`).expect(200);
    const all = [...page1.body.data, ...page2.body.data, ...page3.body.data].map(
      (c: { displayName: string }) => c.displayName,
    );
    expect(all).toHaveLength(5);
    expect(page3.body.nextCursor).toBeNull();
    expect([...all].sort((a, b) => (a < b ? -1 : 1))).toEqual(
      all.slice().sort((a, b) => (a < b ? -1 : 1)),
    );
    expect(all).not.toContain('Foxtrot');

    const desc = await api.get('/customers?sort=-created&limit=1').expect(200);
    expect(desc.body.data[0].displayName).toBe('Echo Ltd');

    await api
      .post('/customers', {
        customerType: 'individual',
        firstName: 'Located',
        location: { line1: '1 Elm St', city: 'Springfield', countryCode: 'US' },
      })
      .expect(201);
    const located = await api.get('/customers?q=Located').expect(200);
    expect(located.body.data[0].primaryCity).toBe('Springfield');

    const search = await api.get('/customers?q=bravo').expect(200);
    expect(search.body.data.map((c: { displayName: string }) => c.displayName)).toEqual([
      'Bravo Inc',
    ]);
    const byPhone = await api
      .get(`/customers?q=${encodeURIComponent('(312) 555-0120')}`)
      .expect(200);
    expect(byPhone.body.data.map((c: { displayName: string }) => c.displayName)).toEqual([
      'Charlie Co',
    ]);
    const tagged = await api.get('/customers?tag=commercial&q=o').expect(200);
    expect(tagged.body.data.map((c: { displayName: string }) => c.displayName).sort()).toEqual([
      'Charlie Co',
      'Echo Ltd',
    ]);
    const withArchived = await api.get('/customers?status=archived').expect(200);
    expect(withArchived.body.data.map((c: { displayName: string }) => c.displayName)).toEqual([
      'Foxtrot',
    ]);
    const wildcard = await api.get('/customers?q=%25').expect(200);
    expect(wildcard.body.data).toEqual([]);
    await api.get('/customers?cursor=garbage').expect(422);
  });

  it('exports matching customers as CSV, audited, and only with data.export', async () => {
    const { api, owner } = await setup();
    await api
      .post('/customers', { customerType: 'business', companyName: '=cmd|calc', tags: ['x'] })
      .expect(201);
    await api.post('/customers', { customerType: 'individual', firstName: 'Zed' }).expect(201);
    const res = await api.get('/customers/export?tag=x').expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toMatch(
      /attachment; filename="customers-\d{4}-\d{2}-\d{2}\.csv"/,
    );
    const lines = res.text.trim().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("'=cmd|calc");
    const audit = await sql.query(
      `select metadata from audit_events where organization_id = $1 and action = 'customer.exported'`,
      [owner.organizationId],
    );
    expect(audit.rows[0].metadata).toMatchObject({ rowCount: 1, filters: { tag: 'x' } });

    const dispatcher = await owner.addMember('dispatcher');
    const dApi = as(dispatcher.agent, owner.organizationId);
    await dApi.get('/customers').expect(200);
    await dApi.get('/customers/export').expect(403);
  });

  it('notes need customer.note.create; technicians cannot browse all customers', async () => {
    const { api, owner } = await setup();
    const c = await api
      .post('/customers', { customerType: 'individual', firstName: 'Nora' })
      .expect(201);
    const note = await api
      .post(`/customers/${c.body.id}/notes`, { body: 'Dog in yard' })
      .expect(201);
    expect(note.body).toMatchObject({
      kind: 'note',
      body: 'Dog in yard',
      actor: { name: 'Olive Owner' },
    });
    const timeline = await api.get(`/customers/${c.body.id}/timeline`).expect(200);
    expect(timeline.body.data[0]).toMatchObject({ kind: 'note', body: 'Dog in yard' });

    const finance = await owner.addMember('finance');
    await as(finance.agent, owner.organizationId)
      .post(`/customers/${c.body.id}/notes`, { body: 'x' })
      .expect(403);
    const tech = await owner.addMember('technician');
    await as(tech.agent, owner.organizationId).get('/customers').expect(403);
    // Notes are append-only for the runtime role.
    const app = new pg.Client({ connectionString: inject('databaseUrls').app });
    await app.connect();
    try {
      await expect(
        app.query(`delete from customer_notes where id = $1`, [note.body.id]),
      ).rejects.toThrow(/permission denied/);
    } finally {
      await app.end();
    }
  });

  it('[PRD 11.2] another organization cannot read or change any of it', async () => {
    const a = await setup();
    const b = await setup();
    const c = await a.api
      .post('/customers', {
        customerType: 'individual',
        firstName: 'Secret',
        email: `${unique('s')}@x.test`,
        location: { line1: '1 Hidden Rd', city: 'Nowhere', countryCode: 'US' },
      })
      .expect(201);
    const locationId = c.body.locations[0].id;
    await b.api.get(`/customers/${c.body.id}`).expect(404);
    await b.api.get(`/customers/${c.body.id}/timeline`).expect(404);
    await b.api.patch(`/customers/${c.body.id}`, { version: 1, firstName: 'Pwned' }).expect(404);
    await b.api.post(`/customers/${c.body.id}/notes`, { body: 'x' }).expect(404);
    await b.api.post(`/customers/${c.body.id}/contacts`, { name: 'x' }).expect(404);
    await b.api.get(`/locations/${locationId}`).expect(404);
    await b.api.patch(`/locations/${locationId}`, { version: 1, city: 'x' }).expect(404);
    const list = await b.api.get('/customers?q=Secret').expect(200);
    expect(list.body.data).toEqual([]);
    const dup = await b.api
      .get(`/customers/duplicates?email=${encodeURIComponent(c.body.email)}`)
      .expect(200);
    expect(dup.body.data).toEqual([]);
    const exported = await b.api.get('/customers/export').expect(200);
    expect(exported.text).not.toContain('Secret');
  });
});
