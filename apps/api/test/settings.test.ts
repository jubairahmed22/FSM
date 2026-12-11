import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[ORG-002][CFG-001] business settings', () => {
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

  const editable = (s: Record<string, unknown>) => {
    const {
      updatedAt: _u,
      nextDocumentNumbers: _n,
      logoUrl: _l,
      organization,
      ...rest
    } = s as {
      updatedAt: string;
      nextDocumentNumbers: unknown;
      logoUrl: unknown;
      organization: Record<string, unknown>;
    };
    const { slug: _s, ...org } = organization;
    return { ...rest, organization: org };
  };

  it('new organizations start with a Monday–Friday week and locale formatting', async () => {
    const owner = await ownerWithOrg();
    const res = await owner.agent
      .get('/api/v1/settings/business')
      .set('X-Organization-Id', owner.organizationId)
      .expect(200);
    expect(res.body).toMatchObject({
      organization: { displayName: 'Acme Heating', timezone: 'Europe/London', locale: 'en-GB' },
      dateFormat: 'locale',
      timeFormat: 'locale',
      defaultVisitMinutes: 60,
      serviceAddress: null,
      version: 1,
    });
    expect(res.body.businessHours.filter((d: { open: boolean }) => d.open)).toHaveLength(5);
  });

  it('saves, persists and audits changed field names', async () => {
    const owner = await ownerWithOrg();
    const current = await owner.agent
      .get('/api/v1/settings/business')
      .set('X-Organization-Id', owner.organizationId)
      .expect(200);
    const body = editable(current.body) as Record<string, unknown> & {
      organization: Record<string, unknown>;
      businessHours: { day: number; open: boolean; start: string; end: string }[];
    };
    body.organization.timezone = 'Europe/Dublin';
    body.businessHours[5] = { day: 6, open: true, start: '09:00', end: '13:00' };
    body.serviceAddress = {
      line1: '1 High St',
      city: 'Leeds',
      postalCode: 'LS1 1AA',
      countryCode: 'GB',
    };
    body.invoiceEmail = 'Billing@Acme.test';
    body.timeFormat = '24h';

    const saved = await owner.agent
      .put('/api/v1/settings/business')
      .set('X-Organization-Id', owner.organizationId)
      .send(body)
      .expect(200);
    expect(saved.body).toMatchObject({
      version: 2,
      organization: { timezone: 'Europe/Dublin' },
      invoiceEmail: 'billing@acme.test',
      timeFormat: '24h',
      serviceAddress: { city: 'Leeds' },
    });
    expect(saved.body.businessHours[5]).toEqual({
      day: 6,
      open: true,
      start: '09:00',
      end: '13:00',
    });

    const reread = await owner.agent
      .get('/api/v1/settings/business')
      .set('X-Organization-Id', owner.organizationId)
      .expect(200);
    expect(reread.body).toEqual(saved.body);

    const audit = await sql.query(
      `select metadata from audit_events where organization_id = $1 and action = 'organization.settings_updated'`,
      [owner.organizationId],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0].metadata.changed.sort()).toEqual(
      [
        'businessHours',
        'invoiceEmail',
        'organization.timezone',
        'serviceAddress',
        'timeFormat',
      ].sort(),
    );
    expect(JSON.stringify(audit.rows[0].metadata)).not.toContain('billing@acme.test');
  });

  it('rejects a stale version so concurrent edits are not lost', async () => {
    const owner = await ownerWithOrg();
    const current = await owner.agent
      .get('/api/v1/settings/business')
      .set('X-Organization-Id', owner.organizationId)
      .expect(200);
    const body = editable(current.body);
    await owner.agent
      .put('/api/v1/settings/business')
      .set('X-Organization-Id', owner.organizationId)
      .send({ ...body, defaultVisitMinutes: 90 })
      .expect(200);
    const stale = await owner.agent
      .put('/api/v1/settings/business')
      .set('X-Organization-Id', owner.organizationId)
      .send({ ...body, defaultVisitMinutes: 30 })
      .expect(409);
    expect(stale.body.code).toBe('edit_conflict');
  });

  it('validates hours, time zone and contact details field by field', async () => {
    const owner = await ownerWithOrg();
    const current = await owner.agent
      .get('/api/v1/settings/business')
      .set('X-Organization-Id', owner.organizationId)
      .expect(200);
    const body = editable(current.body) as Record<string, unknown> & {
      organization: Record<string, unknown>;
      businessHours: { day: number; open: boolean; start: string; end: string }[];
    };
    body.businessHours[0] = { day: 1, open: true, start: '17:00', end: '08:00' };
    body.organization.timezone = 'Mars/Olympus';
    body.contactEmail = 'not-an-email';
    const res = await owner.agent
      .put('/api/v1/settings/business')
      .set('X-Organization-Id', owner.organizationId)
      .send(body)
      .expect(422);
    const paths = (res.body.errors as { path: string }[]).map((e) => e.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        'body.businessHours.0.end',
        'body.organization.timezone',
        'body.contactEmail',
      ]),
    );
  });

  it('[PRD 5.3] every member can read settings; only managers can change them', async () => {
    const owner = await ownerWithOrg();
    const tech = await owner.addMember('technician');
    const current = await tech.agent
      .get('/api/v1/settings/business')
      .set('X-Organization-Id', owner.organizationId)
      .expect(200);
    const denied = await tech.agent
      .put('/api/v1/settings/business')
      .set('X-Organization-Id', owner.organizationId)
      .send(editable(current.body))
      .expect(403);
    expect(denied.body.code).toBe('forbidden');
  });

  it('[CFG-001] document prefixes and footer apply to new numbers', async () => {
    const owner = await ownerWithOrg();
    const current = await owner.agent
      .get('/api/v1/settings/business')
      .set('X-Organization-Id', owner.organizationId)
      .expect(200);
    expect(current.body.documentPrefixes).toEqual({
      request: 'REQ-',
      quote: 'Q-',
      job: 'J-',
      invoice: 'INV-',
    });
    expect(current.body.nextDocumentNumbers.invoice).toBe('INV-0001');

    const body = editable(current.body) as Record<string, unknown>;
    const saved = await owner.agent
      .put('/api/v1/settings/business')
      .set('X-Organization-Id', owner.organizationId)
      .send({
        ...body,
        documentPrefixes: { request: 'R', quote: 'EST-', job: 'WO-', invoice: 'ACME-INV-' },
        documentFooter: 'Thank you for your business. Bank: 00-00-00 12345678',
      })
      .expect(200);
    expect(saved.body.nextDocumentNumbers).toMatchObject({
      invoice: 'ACME-INV-0001',
      quote: 'EST-0001',
    });
    expect(saved.body.documentFooter).toContain('Thank you');

    const bad = await owner.agent
      .put('/api/v1/settings/business')
      .set('X-Organization-Id', owner.organizationId)
      .send({
        ...editable(saved.body),
        documentPrefixes: { ...saved.body.documentPrefixes, invoice: 'INV 2026/' },
      })
      .expect(422);
    expect(bad.body.errors[0].path).toBe('body.documentPrefixes.invoice');
  });

  it('[ORG-002][ORG-004][CFG-001] new documents, emails and screens use the current settings; issued documents keep their snapshot', async () => {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Fran', lastName: 'Format' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '1 Date St', city: 'York', countryCode: 'GB' })
        .expect(201)
    ).body;
    const draft = async () =>
      (
        await owner.agent
          .post('/api/v1/quotes')
          .set(h)
          .send({
            customerId: customer.id,
            serviceLocationId: location.id,
            title: 'Survey',
            expiryDate: '2030-03-14',
            lines: [
              {
                itemType: 'service',
                name: 'Survey',
                quantity: '1',
                unitPrice: '80',
                taxTreatment: 'taxable',
              },
            ],
          })
          .expect(201)
      ).body as { id: string; version: number };
    const send = async (quote: { id: string; version: number }) => {
      await owner.agent
        .post(`/api/v1/quotes/${quote.id}/send`)
        .set(h)
        .send({ version: quote.version, email: 'fran@example.test' })
        .expect(200);
      const outbox = await sql.query(
        `select payload from outbox_events where aggregate_id = $1 and event_type = 'quote.email_requested'`,
        [quote.id],
      );
      return outbox.rows[0].payload as { expiryDate: string };
    };

    const invoiceDraft = async () =>
      (
        await owner.agent
          .post('/api/v1/invoices')
          .set(h)
          .send({
            customerId: customer.id,
            serviceLocationId: location.id,
            title: 'Survey',
            lines: [
              {
                itemType: 'service',
                name: 'Survey',
                quantity: '1',
                unitPrice: '80',
                taxTreatment: 'taxable',
              },
            ],
          })
          .expect(201)
      ).body as { id: string; version: number };
    const invoiceDocument = async (id: string) =>
      (await owner.agent.get(`/api/v1/invoices/${id}/document`).set(h).expect(200)).body;

    // Before the change: the language's own long date (en-GB).
    const before = await draft();
    expect((await send(before)).expiryDate).toBe('14 March 2030');
    const billed = await invoiceDraft();
    await owner.agent
      .post(`/api/v1/invoices/${billed.id}/issue`)
      .set(h)
      .send({ version: billed.version })
      .expect(200);
    const issuedInvoice = await invoiceDocument(billed.id);
    expect(issuedInvoice).toMatchObject({
      issued: true,
      locale: 'en-GB',
      business: { name: 'Acme Heating', footer: null },
    });

    const current = await owner.agent.get('/api/v1/settings/business').set(h).expect(200);
    const body = editable(current.body) as Record<string, unknown> & {
      organization: Record<string, unknown>;
    };
    await owner.agent
      .put('/api/v1/settings/business')
      .set(h)
      .send({
        ...body,
        organization: {
          ...body.organization,
          displayName: 'Acme Renamed',
          locale: 'en-US',
          defaultCurrency: 'EUR',
        },
        documentFooter: 'Registered in England',
        dateFormat: 'ymd',
        timeFormat: '24h',
      })
      .expect(200);

    // Every screen reads the language, zone and formats from the current organization.
    const organization = await owner.agent.get('/api/v1/organizations/current').set(h).expect(200);
    expect(organization.body).toMatchObject({
      displayName: 'Acme Renamed',
      locale: 'en-US',
      timezone: 'Europe/London',
      dateFormat: 'ymd',
      timeFormat: '24h',
    });

    // The issued revision keeps everything it was issued with.
    const issued = await owner.agent
      .get(`/api/v1/quotes/${before.id}/revisions/1`)
      .set(h)
      .expect(200);
    expect(issued.body).toMatchObject({
      locale: 'en-GB',
      currency: 'GBP',
      dateFormat: 'locale',
      business: { name: 'Acme Heating', footer: null },
    });

    // New documents and emails use the current settings.
    const after = await draft();
    const preview = await owner.agent.get(`/api/v1/quotes/${after.id}/preview`).set(h).expect(200);
    expect(preview.body).toMatchObject({
      locale: 'en-US',
      currency: 'EUR',
      dateFormat: 'ymd',
      business: { name: 'Acme Renamed', footer: 'Registered in England' },
    });
    expect((await send(after)).expiryDate).toBe('2030-03-14');
    const reissued = await owner.agent
      .get(`/api/v1/quotes/${before.id}/revisions/1`)
      .set(h)
      .expect(200);
    expect(reissued.body).toEqual(issued.body);

    // Invoices too: a new draft shows the saved branding; the issued one keeps its snapshot.
    const newInvoice = await invoiceDocument((await invoiceDraft()).id);
    expect(newInvoice).toMatchObject({
      issued: false,
      locale: 'en-US',
      currency: 'EUR',
      dateFormat: 'ymd',
      business: { name: 'Acme Renamed', footer: 'Registered in England' },
    });
    expect(await invoiceDocument(billed.id)).toEqual(issuedInvoice);
  });

  describe('[ORG-004] logo upload', () => {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    );

    async function upload(
      owner: Awaited<ReturnType<typeof ownerWithOrg>>,
      bytes: Buffer,
      contentType: string,
    ) {
      const presign = await owner.agent
        .post('/api/v1/settings/branding/logo/upload-url')
        .set('X-Organization-Id', owner.organizationId)
        .send({ contentType, sizeBytes: bytes.length })
        .expect(201);
      const put = await fetch(presign.body.uploadUrl, {
        method: 'PUT',
        headers: presign.body.headers,
        body: bytes,
      });
      expect(put.status).toBe(200);
      return presign.body.uploadKey as string;
    }

    it('uploads, confirms, serves and removes a logo', async () => {
      const owner = await ownerWithOrg();
      const key = await upload(owner, png, 'image/png');
      const confirmed = await owner.agent
        .put('/api/v1/settings/branding/logo')
        .set('X-Organization-Id', owner.organizationId)
        .send({ uploadKey: key })
        .expect(200);
      const image = await fetch(confirmed.body.logoUrl);
      expect(image.status).toBe(200);
      expect(Buffer.from(await image.arrayBuffer()).equals(png)).toBe(true);

      const settings = await owner.agent
        .get('/api/v1/settings/business')
        .set('X-Organization-Id', owner.organizationId)
        .expect(200);
      expect(settings.body.logoUrl).toContain(key);

      await owner.agent
        .delete('/api/v1/settings/branding/logo')
        .set('X-Organization-Id', owner.organizationId)
        .expect(204);
      const after = await owner.agent
        .get('/api/v1/settings/business')
        .set('X-Organization-Id', owner.organizationId)
        .expect(200);
      expect(after.body.logoUrl).toBeNull();
      const audit = await sql.query(
        `select action from audit_events where organization_id = $1 and action like 'organization.logo%' order by id`,
        [owner.organizationId],
      );
      expect(audit.rows.map((r) => r.action)).toEqual([
        'organization.logo_updated',
        'organization.logo_removed',
      ]);
    });

    it('[ORG-004] keeps the logo an issued quote was sent with after it is replaced or removed', async () => {
      const owner = await ownerWithOrg();
      const h = { 'X-Organization-Id': owner.organizationId };
      const setLogo = async (bytes: Buffer) => {
        const key = await upload(owner, bytes, 'image/png');
        const res = await owner.agent
          .put('/api/v1/settings/branding/logo')
          .set(h)
          .send({ uploadKey: key })
          .expect(200);
        return res.body.logoUrl as string;
      };
      const customer = (
        await owner.agent
          .post('/api/v1/customers')
          .set(h)
          .send({ customerType: 'individual', firstName: 'Lou', lastName: 'Logo' })
          .expect(201)
      ).body;
      const location = (
        await owner.agent
          .post(`/api/v1/customers/${customer.id}/locations`)
          .set(h)
          .send({ line1: '3 Brand Row', city: 'York', countryCode: 'GB' })
          .expect(201)
      ).body;
      const quote = async () =>
        (
          await owner.agent
            .post('/api/v1/quotes')
            .set(h)
            .send({
              customerId: customer.id,
              serviceLocationId: location.id,
              title: 'Survey',
              lines: [
                {
                  itemType: 'service',
                  name: 'Survey',
                  quantity: '1',
                  unitPrice: '80',
                  taxTreatment: 'taxable',
                },
              ],
            })
            .expect(201)
        ).body as { id: string; version: number };
      const logoOf = async (url: string) => {
        const body = (await owner.agent.get(url).set(h).expect(200)).body;
        if (!body.business.logoUrl) return null;
        const res = await fetch(body.business.logoUrl);
        return Buffer.from(await res.arrayBuffer());
      };

      const first = Buffer.concat([png, Buffer.from('first')]);
      const unused = await setLogo(Buffer.concat([png, Buffer.from('unused')]));
      await setLogo(first);
      const sent = await quote();
      await owner.agent
        .post(`/api/v1/quotes/${sent.id}/send`)
        .set(h)
        .send({ version: sent.version })
        .expect(200);
      const issued = `/api/v1/quotes/${sent.id}/revisions/1`;
      expect((await logoOf(issued))?.equals(first)).toBe(true);

      // A new logo brands new documents; the issued revision keeps the first one.
      const second = Buffer.concat([png, Buffer.from('second')]);
      await setLogo(second);
      expect((await logoOf(issued))?.equals(first)).toBe(true);
      expect((await logoOf(`/api/v1/quotes/${(await quote()).id}/preview`))?.equals(second)).toBe(
        true,
      );
      // Removing the logo leaves issued documents alone too.
      await owner.agent.delete('/api/v1/settings/branding/logo').set(h).expect(204);
      expect((await logoOf(issued))?.equals(first)).toBe(true);
      expect(await logoOf(`/api/v1/quotes/${(await quote()).id}/preview`)).toBeNull();
      // A replaced logo that no document used is deleted from storage.
      expect((await fetch(unused)).status).toBe(404);
    });

    it('rejects SVG, oversize files and content that is not the declared image', async () => {
      const owner = await ownerWithOrg();
      const presign = (body: object) =>
        owner.agent
          .post('/api/v1/settings/branding/logo/upload-url')
          .set('X-Organization-Id', owner.organizationId)
          .send(body);
      expect((await presign({ contentType: 'image/svg+xml', sizeBytes: 100 })).status).toBe(422);
      expect((await presign({ contentType: 'image/png', sizeBytes: 3 * 1024 * 1024 })).status).toBe(
        422,
      );

      const fake = Buffer.from('<html><script>alert(1)</script></html>');
      const key = await upload(owner, fake, 'image/png');
      const res = await owner.agent
        .put('/api/v1/settings/branding/logo')
        .set('X-Organization-Id', owner.organizationId)
        .send({ uploadKey: key })
        .expect(422);
      expect(res.body.code).toBe('invalid_logo');
    });

    it('cannot claim another organization’s upload, and technicians cannot upload', async () => {
      const a = await ownerWithOrg();
      const b = await ownerWithOrg();
      const key = await upload(a, png, 'image/png');
      await b.agent
        .put('/api/v1/settings/branding/logo')
        .set('X-Organization-Id', b.organizationId)
        .send({ uploadKey: key })
        .expect(422);
      const tech = await a.addMember('technician');
      await tech.agent
        .post('/api/v1/settings/branding/logo/upload-url')
        .set('X-Organization-Id', a.organizationId)
        .send({ contentType: 'image/png', sizeBytes: 10 })
        .expect(403);
    });

    it('a presigned URL only accepts the declared length', async () => {
      const owner = await ownerWithOrg();
      const presign = await owner.agent
        .post('/api/v1/settings/branding/logo/upload-url')
        .set('X-Organization-Id', owner.organizationId)
        .send({ contentType: 'image/png', sizeBytes: png.length })
        .expect(201);
      const put = await fetch(presign.body.uploadUrl, {
        method: 'PUT',
        headers: presign.body.headers,
        body: Buffer.concat([png, Buffer.alloc(1024)]),
      });
      expect(put.status).toBeGreaterThanOrEqual(400);
    });
  });
});
