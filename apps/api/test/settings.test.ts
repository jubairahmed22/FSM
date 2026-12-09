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
      organization,
      ...rest
    } = s as {
      updatedAt: string;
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
});
