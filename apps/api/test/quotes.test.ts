import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[QUO-001][QUO-002][REQ-003] quotes', () => {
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

  async function setup() {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Quinn', lastName: 'Quote' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '4 Birch Rd', city: 'York', countryCode: 'GB' })
        .expect(201)
    ).body;
    const item = (
      await owner.agent
        .post('/api/v1/catalog/items')
        .set(h)
        .send({
          itemType: 'service',
          name: 'Boiler service',
          unitPrice: '89.5',
          internalCost: '40',
          taxTreatment: 'taxable',
        })
        .expect(201)
    ).body;
    return { owner, h, customer, location, item };
  }
  type Setup = Awaited<ReturnType<typeof setup>>;

  const line = (over: object = {}) => ({
    itemType: 'service',
    name: 'Labour',
    quantity: '1',
    unitPrice: '100',
    taxTreatment: 'taxable',
    ...over,
  });

  const create = (s: Setup, extra: object = {}, agent = s.owner.agent) =>
    agent
      .post('/api/v1/quotes')
      .set(s.h)
      .send({
        customerId: s.customer.id,
        serviceLocationId: s.location.id,
        title: 'Boiler replacement',
        ...extra,
      });

  it('creates numbered drafts with organization defaults and moves the request to quoted', async () => {
    const s = await setup();
    await sql.query(
      `update organization_settings set default_tax_rate = 20, quote_validity_days = 14
        where organization_id = $1`,
      [s.owner.organizationId],
    );
    const request = (
      await s.owner.agent
        .post('/api/v1/requests')
        .set(s.h)
        .send({ customerId: s.customer.id, title: 'New boiler', source: 'phone' })
        .expect(201)
    ).body;

    const res = await create(s, { requestId: request.id });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const quote = res.body;
    expect(quote).toMatchObject({
      number: 'Q-0001',
      status: 'draft',
      currency: 'GBP',
      taxRate: '20',
      request: { id: request.id, number: request.number },
      serviceLocation: { label: '4 Birch Rd, York' },
      totals: { subtotal: '0.00', total: '0.00' },
      issuedRevision: 0,
      firstViewedAt: null,
      createdBy: { name: 'Olive Owner' },
    });
    const days = (Date.parse(quote.expiryDate) - Date.parse(quote.issueDate)) / 86_400_000;
    expect(days).toBe(14);

    const after = (await s.owner.agent.get(`/api/v1/requests/${request.id}`).set(s.h)).body;
    expect(after.status).toBe('quoted');
    expect((await create(s, { requestId: request.id }).expect(201)).body.number).toBe('Q-0002');

    const list = await s.owner.agent
      .get(`/api/v1/quotes?requestId=${request.id}`)
      .set(s.h)
      .expect(200);
    expect(list.body.data.map((q: { number: string }) => q.number)).toEqual(['Q-0002', 'Q-0001']);

    const audit = await sql.query(
      `select action, metadata from audit_events where entity_id = $1 order by id`,
      [request.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual(['request.created', 'request.status_changed']);
    expect(audit.rows[1].metadata).toMatchObject({
      from: 'new',
      to: 'quoted',
      quoteNumber: 'Q-0001',
    });

    // Declined requests must be reopened before quoting.
    await sql.query(`update requests set status = 'declined' where id = $1`, [request.id]);
    const declined = await create(s, { requestId: request.id }).expect(409);
    expect(declined.body.code).toBe('request_not_open');
  });

  it('calculates authoritative totals and snapshots catalog prices and costs', async () => {
    const s = await setup();
    const res = await create(s, {
      taxRate: '10',
      lines: [
        line({
          catalogItemId: s.item.id,
          name: 'Boiler service',
          quantity: '2',
          unitPrice: '89.5',
        }),
        line({ itemType: 'material', name: 'Valve', quantity: '3', unitPrice: '0.333' }),
        line({ itemType: 'fee', name: 'Permit', unitPrice: '25', taxTreatment: 'exempt' }),
        line({ itemType: 'discount', name: 'Loyalty', unitPrice: '10' }),
      ],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.totals).toEqual({
      subtotal: '205.00',
      discount: '10.00',
      tax: '17.00',
      total: '212.00',
    });
    expect(res.body.lines.map((l: { lineTotal: string }) => l.lineTotal)).toEqual([
      '179.00',
      '1.00',
      '25.00',
      '-10.00',
    ]);
    expect(res.body.lines[0]).toMatchObject({ unitCost: '40', position: 0 });

    // Later catalog changes do not alter the quote.
    await s.owner.agent
      .patch(`/api/v1/catalog/items/${s.item.id}`)
      .set(s.h)
      .send({ unitPrice: '120', version: s.item.version })
      .expect(200);
    const again = await s.owner.agent.get(`/api/v1/quotes/${res.body.id}`).set(s.h).expect(200);
    expect(again.body.lines[0].unitPrice).toBe('89.5');

    // Costs are hidden from people who do not manage pricing (CAT-003).
    const dispatcher = await s.owner.addMember('dispatcher');
    const seen = await dispatcher.agent.get(`/api/v1/quotes/${res.body.id}`).set(s.h).expect(200);
    expect(seen.body.lines[0]).not.toHaveProperty('unitCost');
    expect(seen.body.totals.total).toBe('212.00');
  });

  it('rejects invalid lines and references', async () => {
    const s = await setup();
    let res = await create(s, {
      lines: [line({ unitPrice: '5' }), line({ itemType: 'discount', unitPrice: '6' })],
    }).expect(422);
    expect(res.body.errors[0]).toMatchObject({
      path: 'body.lines',
      code: 'discount_exceeds_subtotal',
    });
    res = await create(s, { lines: [line({ quantity: '0' })] }).expect(422);
    expect(res.body.errors[0].path).toBe('body.lines.0.quantity');
    res = await create(s, { taxRate: '101' }).expect(422);
    expect(res.body.errors[0].path).toBe('body.taxRate');

    const other = await setup();
    res = await create(s, { serviceLocationId: other.location.id }).expect(422);
    expect(res.body.errors[0].path).toBe('body.serviceLocationId');
    res = await create(s, { lines: [line({ catalogItemId: other.item.id })] }).expect(422);
    expect(res.body.errors[0].path).toBe('body.lines.0.catalogItemId');
    // Another organization's header is not even acknowledged.
    await create(other, {}, s.owner.agent).expect(404);

    const finance = await s.owner.addMember('finance');
    await create(s, {}, finance.agent).expect(403);
  });

  it('edits drafts only, detects conflicts and voids with a reason', async () => {
    const s = await setup();
    let quote = (await create(s, { lines: [line()] }).expect(201)).body;
    const patch = (body: object, agent = s.owner.agent) =>
      agent
        .patch(`/api/v1/quotes/${quote.id}`)
        .set(s.h)
        .send({ version: quote.version, ...body });

    quote = (
      await patch({
        title: 'Revised scope',
        lines: [line({ name: 'Second' }), line({ name: 'First', quantity: '2' })],
      }).expect(200)
    ).body;
    expect(quote.lines.map((l: { name: string }) => l.name)).toEqual(['Second', 'First']);
    expect(quote.totals.total).toBe('300.00');

    // Changing only the tax rate recalculates with the stored lines.
    quote = (await patch({ taxRate: '5' }).expect(200)).body;
    expect(quote.totals).toMatchObject({ tax: '15.00', total: '315.00' });

    const stale = await s.owner.agent
      .patch(`/api/v1/quotes/${quote.id}`)
      .set(s.h)
      .send({ version: quote.version - 1, title: 'x' })
      .expect(409);
    expect(stale.body.code).toBe('edit_conflict');

    const dispatcher = await s.owner.addMember('dispatcher');
    await s.owner.agent
      .post(`/api/v1/quotes/${quote.id}/void`)
      .set(s.h)
      .send({ version: quote.version, reason: '' })
      .expect(422);
    await dispatcher.agent
      .post(`/api/v1/quotes/${quote.id}/void`)
      .set(s.h)
      .send({ version: quote.version, reason: 'Duplicate' })
      .expect(403);
    quote = (
      await s.owner.agent
        .post(`/api/v1/quotes/${quote.id}/void`)
        .set(s.h)
        .send({ version: quote.version, reason: 'Duplicate' })
        .expect(200)
    ).body;
    expect(quote).toMatchObject({ status: 'voided', voidReason: 'Duplicate' });

    const locked = await patch({ title: 'Too late' }).expect(409);
    expect(locked.body.code).toBe('quote_not_editable');

    const open = await s.owner.agent.get('/api/v1/quotes').set(s.h).expect(200);
    expect(open.body.data).toHaveLength(0);
    const all = await s.owner.agent.get('/api/v1/quotes?status=all').set(s.h).expect(200);
    expect(all.body.data[0].total).toBe('315.00');

    const audit = await sql.query(
      `select action from audit_events where entity_id = $1 order by id`,
      [quote.id],
    );
    expect(audit.rows.map((r) => r.action)).toEqual([
      'quote.created',
      'quote.updated',
      'quote.updated',
      'quote.voided',
    ]);
  });
});
