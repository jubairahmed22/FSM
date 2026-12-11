import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import type { Agent } from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

interface Entry {
  kind: 'note' | 'event' | 'message';
  body: string;
  entity: { type: string; id: string } | null;
  metadata: Record<string, unknown>;
}

describe('[CRM-003] customer history', () => {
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

  it('[CRM-003] gathers requests, quotes, jobs, visits, invoices, payments and emails, scoped to what each role may read', async () => {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const post = async (url: string, body: object, status = 201) =>
      (await owner.agent.post(`/api/v1${url}`).set(h).send(body).expect(status)).body;
    await owner.agent
      .put('/api/v1/settings/notifications')
      .set(h)
      .send({ customerVisitEmails: true })
      .expect(200);

    const customer = await post('/customers', {
      customerType: 'individual',
      firstName: 'Hana',
      lastName: 'History',
      email: 'hana@example.test',
    });
    const location = await post(`/customers/${customer.id}/locations`, {
      line1: '9 Record Row',
      city: 'Bath',
      countryCode: 'GB',
    });
    await post(`/customers/${customer.id}/notes`, { body: 'Prefers mornings' });
    const request = await post('/requests', {
      customerId: customer.id,
      title: 'Noisy boiler',
      source: 'phone',
    });
    const line = {
      itemType: 'service',
      name: 'Service visit',
      quantity: '1',
      unitPrice: '90',
      taxTreatment: 'taxable',
    };
    const quote = await post('/quotes', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Boiler service',
      lines: [line],
    });
    await post(
      `/quotes/${quote.id}/send`,
      { version: quote.version, email: 'hana@example.test' },
      200,
    );
    const job = await post('/jobs', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Boiler service',
      lines: [line],
    });
    await post(`/jobs/${job.id}/visits`, {
      startAt: '2027-06-01T09:00:00Z',
      endAt: '2027-06-01T10:00:00Z',
    });
    const project = await post('/projects', { name: 'Loft photos', customerId: customer.id });
    const invoice = await post(`/jobs/${job.id}/invoices`, {});
    await post(
      `/invoices/${invoice.id}/issue`,
      { version: invoice.version, email: 'hana@example.test' },
      200,
    );
    await post(`/invoices/${invoice.id}/payments`, {
      amount: '20.00',
      method: 'bank_transfer',
      receivedOn: new Date().toISOString().slice(0, 10),
      idempotencyKey: randomUUID(),
    });

    const timeline = async (agent: Agent) =>
      (await agent.get(`/api/v1/customers/${customer.id}/timeline`).set(h).expect(200)).body
        .data as Entry[];
    const all = await timeline(owner.agent);
    const actions = (entries: Entry[]) =>
      entries.filter((e) => e.kind === 'event').map((e) => e.body);
    expect(actions(all)).toEqual(
      expect.arrayContaining([
        'customer.created',
        'location.created',
        'request.created',
        'quote.created',
        'quote.sent',
        'job.created',
        'project.created',
        'visit.created',
        'invoice.created',
        'invoice.issued',
        'payment.recorded',
      ]),
    );
    expect(all.find((e) => e.kind === 'note')).toMatchObject({
      body: 'Prefers mornings',
      entity: null,
    });

    // Each entry links to the record it is about.
    const entityOf = (action: string) => all.find((e) => e.body === action)?.entity;
    expect(entityOf('request.created')).toEqual({ type: 'request', id: request.id });
    expect(entityOf('quote.sent')).toEqual({ type: 'quote', id: quote.id });
    expect(entityOf('job.created')).toEqual({ type: 'job', id: job.id });
    expect(entityOf('visit.created')).toEqual({ type: 'job', id: job.id });
    expect(entityOf('project.created')).toEqual({ type: 'project', id: project.id });
    expect(entityOf('payment.recorded')).toEqual({ type: 'invoice', id: invoice.id });

    // Emails sent to the customer, with what happened to each.
    const emails = all.filter((e) => e.kind === 'message');
    expect(emails.map((e) => e.body).sort()).toEqual(['invoice', 'quote', 'visit_customer']);
    expect(emails.find((e) => e.body === 'invoice')).toMatchObject({
      entity: { type: 'invoice', id: invoice.id },
      metadata: { status: 'queued', recipientEmail: 'hana@example.test', suppressReason: null },
    });
    expect(emails.find((e) => e.body === 'visit_customer')?.entity).toEqual({
      type: 'job',
      id: job.id,
    });

    // Dispatchers read invoices but not payments; finance reads payments but not requests.
    const dispatcher = await owner.addMember('dispatcher', 'Dana Dispatch');
    const forDispatcher = await timeline(dispatcher.agent);
    expect(actions(forDispatcher)).toEqual(
      expect.arrayContaining(['request.created', 'invoice.issued']),
    );
    expect(actions(forDispatcher)).not.toContain('payment.recorded');
    const finance = await owner.addMember('finance', 'Fran Finance');
    const forFinance = await timeline(finance.agent);
    expect(actions(forFinance)).toEqual(
      expect.arrayContaining(['quote.sent', 'invoice.issued', 'payment.recorded']),
    );
    expect(forFinance.some((e) => e.entity?.type === 'request')).toBe(false);
    // Technicians see customers through their assigned jobs only, not whole histories.
    const technician = await owner.addMember('technician', 'Theo Tech');
    await technician.agent.get(`/api/v1/customers/${customer.id}/timeline`).set(h).expect(403);

    // Another organization sees none of it, and nothing it records lands on this customer.
    const other = await ownerWithOrg('Oscar Other');
    await other.agent
      .get(`/api/v1/customers/${customer.id}/timeline`)
      .set({ 'X-Organization-Id': other.organizationId })
      .expect(404);
    await sql.query(
      `insert into audit_events (id, organization_id, actor_type, action, entity_type, metadata)
       values (gen_random_uuid(), $1, 'system', 'quote.created', 'quote', $2)`,
      [other.organizationId, { customerId: customer.id }],
    );
    const after = await timeline(owner.agent);
    expect(actions(after).filter((a) => a === 'quote.created')).toHaveLength(1);
  });
});
