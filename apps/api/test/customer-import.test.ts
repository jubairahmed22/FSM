import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('customer CSV import with field mapping and duplicate preview (PRD 19.3)', () => {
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

  const rows = [
    // 1: a person with an address; country falls back to the organization's (GB).
    {
      firstName: 'Ida',
      lastName: 'Import',
      email: 'IDA@example.test',
      phone: '020 7946 0001',
      tags: 'vip; Gutter',
      line1: '1 Import Row',
      city: 'Leeds',
      postalCode: 'LS1 1AA',
    },
    // 2: a business with only a company name and a blank type.
    { companyName: 'Acme Roofing', email: 'office@acme.test', serviceEmails: 'no' },
    // 3: invalid: no name, bad email, bad consent word.
    { email: 'not-an-email', serviceEmails: 'maybe' },
    // 4: same phone as the existing customer.
    { firstName: 'Dup', lastName: 'Existing', phone: '(020) 7946-0999' },
    // 5: same email as row 1 in this file.
    { firstName: 'Ida', lastName: 'Again', email: 'ida@example.test' },
    // 6: address without a city.
    { firstName: 'Half', lastName: 'Address', line1: '9 Nowhere' },
  ];

  it('previews rows without writing, flags invalid rows and duplicates in the org and the file', async () => {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const existing = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Ezra', phone: '020 7946 0999' })
        .expect(201)
    ).body;

    const res = await owner.agent
      .post('/api/v1/customers/import/preview')
      .set(h)
      .send({ rows })
      .expect(200);
    expect(res.body.counts).toEqual({ ready: 2, invalid: 2, duplicate: 2 });
    const byRow = (n: number) => res.body.rows.find((r: { row: number }) => r.row === n);
    expect(byRow(1)).toMatchObject({ status: 'ready', displayName: 'Ida Import' });
    expect(byRow(2)).toMatchObject({ status: 'ready', displayName: 'Acme Roofing' });
    const invalid = byRow(3);
    expect(invalid.status).toBe('invalid');
    expect(invalid.errors.map((e: { field: string }) => e.field).sort()).toEqual(
      ['companyName', 'email', 'serviceEmails'].sort(),
    );
    expect(byRow(4)).toMatchObject({ status: 'duplicate', duplicateOfRow: null });
    expect(byRow(4).matches.map((m: { id: string }) => m.id)).toEqual([existing.id]);
    expect(byRow(5)).toMatchObject({ status: 'duplicate', duplicateOfRow: 1, matches: [] });
    expect(byRow(6)).toMatchObject({ status: 'invalid', errors: [{ field: 'city' }] });

    const count = await sql.query(
      'select count(*)::int as n from customers where organization_id = $1',
      [owner.organizationId],
    );
    expect(count.rows[0].n).toBe(1);
  });

  it('imports each row on its own, skips duplicates unless confirmed, and audits the run', async () => {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    await owner.agent
      .post('/api/v1/customers')
      .set(h)
      .send({ customerType: 'individual', firstName: 'Ezra', phone: '020 7946 0999' })
      .expect(201);

    const res = await owner.agent
      .post('/api/v1/customers/import')
      .set(h)
      .send({ rows, createDuplicates: [4] })
      .expect(200);
    expect(res.body.created.map((c: { row: number }) => c.row)).toEqual([1, 2, 4]);
    // Row 5 matches row 1, which now exists, so it is skipped like any other duplicate.
    expect(res.body.skipped.map((s: { row: number }) => s.row)).toEqual([5]);
    expect(res.body.skipped[0].matchedCustomerIds).toEqual([res.body.created[0].customerId]);
    expect(res.body.failed.map((f: { row: number }) => f.row)).toEqual([3, 6]);

    const ida = (
      await owner.agent
        .get(`/api/v1/customers/${res.body.created[0].customerId}`)
        .set(h)
        .expect(200)
    ).body;
    expect(ida).toMatchObject({ email: 'ida@example.test', tags: ['gutter', 'vip'] });
    expect(ida.locations).toHaveLength(1);
    expect(ida.locations[0]).toMatchObject({
      line1: '1 Import Row',
      city: 'Leeds',
      countryCode: 'GB',
    });
    const acme = (
      await owner.agent
        .get(`/api/v1/customers/${res.body.created[1].customerId}`)
        .set(h)
        .expect(200)
    ).body;
    expect(acme).toMatchObject({ customerType: 'business', serviceEmails: false });

    const audit = await sql.query(
      `select action, metadata from audit_events where organization_id = $1
        and action in ('customer.created', 'customer.imported') order by occurred_at, id`,
      [owner.organizationId],
    );
    const imported = audit.rows.filter((r) => r.metadata.source === 'csv_import');
    expect(imported).toHaveLength(3);
    expect(imported.every((r) => r.metadata.importId === res.body.importId)).toBe(true);
    expect(imported[2].metadata.duplicateOverride.reason).toMatch(/import preview/);
    const summary = audit.rows.find((r) => r.action === 'customer.imported');
    expect(summary.metadata).toMatchObject({
      importId: res.body.importId,
      rows: 6,
      created: 3,
      skipped: 1,
      failed: 2,
    });
  });

  it('needs customer.create, caps the file size and keeps tenants apart', async () => {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const tech = await owner.addMember('technician');
    await tech.agent.post('/api/v1/customers/import/preview').set(h).send({ rows }).expect(403);
    await tech.agent.post('/api/v1/customers/import').set(h).send({ rows }).expect(403);
    await owner.agent.post('/api/v1/customers/import').set(h).send({ rows: [] }).expect(422);
    await owner.agent
      .post('/api/v1/customers/import/preview')
      .set(h)
      .send({ rows: Array.from({ length: 1001 }, () => ({ firstName: 'X' })) })
      .expect(422);

    // A customer in another organization is not a duplicate here.
    const other = await ownerWithOrg();
    await other.agent
      .post('/api/v1/customers')
      .set({ 'X-Organization-Id': other.organizationId })
      .send({ customerType: 'individual', firstName: 'Ida', email: 'ida@example.test' })
      .expect(201);
    const res = await owner.agent
      .post('/api/v1/customers/import/preview')
      .set(h)
      .send({ rows: [rows[0]] })
      .expect(200);
    expect(res.body.rows[0]).toMatchObject({ status: 'ready', matches: [] });
  });
});
