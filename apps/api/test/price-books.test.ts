import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[CAT-005] price books', () => {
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
    const item = async (name: string, unitPrice: string) =>
      (
        await owner.agent
          .post('/api/v1/catalog/items')
          .set(h)
          .send({ itemType: 'service', name, unitPrice, taxTreatment: 'taxable' })
          .expect(201)
      ).body;
    const boiler = await item('Boiler service', '100');
    const filter = await item('Filter', '20');
    const customer = async (lastName: string, tags: string[]) =>
      (
        await owner.agent
          .post('/api/v1/customers')
          .set(h)
          .send({ customerType: 'individual', firstName: 'Pat', lastName, tags })
          .expect(201)
      ).body;
    const trade = await customer('Trade', ['Commercial']);
    const home = await customer('Home', []);
    const book = (body: object) =>
      owner.agent.post('/api/v1/catalog/price-books').set(h).send(body);
    const prices = (customerId: string, date?: string) =>
      owner.agent
        .get('/api/v1/catalog/prices')
        .query({ customerId, ...(date ? { date } : {}) })
        .set(h)
        .expect(200)
        .then((r) =>
          Object.fromEntries(
            r.body.prices.map(
              (p: {
                catalogItemId: string;
                unitPrice: string;
                priceBook: { name: string } | null;
              }) => [p.catalogItemId, [p.unitPrice, p.priceBook?.name ?? null]],
            ),
          ),
        );
    return { owner, h, boiler, filter, trade, home, book, prices };
  }

  it('picks prices deterministically by segment, then date, falling back to the catalog', async () => {
    const s = await setup();
    const tradeBook = (
      await s
        .book({
          name: 'Trade',
          customerTag: 'commercial',
          entries: [{ catalogItemId: s.boiler.id, unitPrice: '80.00' }],
        })
        .expect(201)
    ).body;
    expect(tradeBook).toMatchObject({
      customerTag: 'commercial',
      entries: [{ itemName: 'Boiler service', unitPrice: '80' }],
      status: 'active',
    });
    await s
      .book({
        name: 'Spring 2030',
        effectiveFrom: '2030-03-01',
        effectiveTo: '2030-05-31',
        entries: [
          { catalogItemId: s.boiler.id, unitPrice: '90' },
          { catalogItemId: s.filter.id, unitPrice: '18' },
        ],
      })
      .expect(201);

    expect(await s.prices(s.trade.id, '2030-03-15')).toEqual({
      [s.boiler.id]: ['80', 'Trade'],
      [s.filter.id]: ['18', 'Spring 2030'],
    });
    expect(await s.prices(s.home.id, '2030-03-15')).toEqual({
      [s.boiler.id]: ['90', 'Spring 2030'],
      [s.filter.id]: ['18', 'Spring 2030'],
    });
    expect(await s.prices(s.home.id, '2030-06-01')).toEqual({
      [s.boiler.id]: ['100', null],
      [s.filter.id]: ['20', null],
    });

    // Archived books stop applying.
    await s.owner.agent
      .patch(`/api/v1/catalog/price-books/${tradeBook.id}`)
      .set(s.h)
      .send({ status: 'archived', version: tradeBook.version })
      .expect(200);
    expect((await s.prices(s.trade.id, '2030-03-15'))[s.boiler.id]).toEqual(['90', 'Spring 2030']);
  });

  it('quote lines keep the book their price came from, even after the book changes', async () => {
    const s = await setup();
    const tradeBook = (
      await s
        .book({
          name: 'Trade',
          customerTag: 'Commercial',
          entries: [{ catalogItemId: s.boiler.id, unitPrice: '80' }],
        })
        .expect(201)
    ).body;
    const location = (
      await s.owner.agent
        .post(`/api/v1/customers/${s.trade.id}/locations`)
        .set(s.h)
        .send({ line1: '1 Price St', city: 'York', countryCode: 'GB' })
        .expect(201)
    ).body;
    const line = (unitPrice: string) => ({
      catalogItemId: s.boiler.id,
      itemType: 'service',
      name: 'Boiler service',
      quantity: '1',
      unitPrice,
      taxTreatment: 'taxable',
    });
    const quote = (
      await s.owner.agent
        .post('/api/v1/quotes')
        .set(s.h)
        .send({
          customerId: s.trade.id,
          serviceLocationId: location.id,
          title: 'Service',
          lines: [line('80'), line('75')],
        })
        .expect(201)
    ).body;
    expect(quote.lines.map((l: { priceBook: unknown }) => l.priceBook)).toEqual([
      { id: tradeBook.id, name: 'Trade' },
      null,
    ]);
    await s.owner.agent
      .patch(`/api/v1/catalog/price-books/${tradeBook.id}`)
      .set(s.h)
      .send({
        name: 'Trade 2027',
        entries: [{ catalogItemId: s.boiler.id, unitPrice: '70' }],
        version: tradeBook.version,
      })
      .expect(200);
    const again = await s.owner.agent.get(`/api/v1/quotes/${quote.id}`).set(s.h).expect(200);
    expect(again.body.lines[0]).toMatchObject({
      unitPrice: '80',
      priceBook: { id: tradeBook.id, name: 'Trade' },
    });
  });

  it('validates books and keeps them to catalog managers', async () => {
    const s = await setup();
    await s.book({ name: 'Dup' }).expect(201);
    await s
      .book({ name: 'Dup' })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('price_book_name_taken'));
    const bad = await s
      .book({ name: 'Dates', effectiveFrom: '2030-02-01', effectiveTo: '2030-01-01' })
      .expect(422);
    expect(bad.body.errors[0].path).toBe('body.effectiveTo');
    const unknown = await s
      .book({
        name: 'Ghost',
        entries: [{ catalogItemId: '00000000-0000-4000-8000-000000000000', unitPrice: '1' }],
      })
      .expect(422);
    expect(unknown.body.errors[0]).toMatchObject({
      path: 'body.entries.0.catalogItemId',
      code: 'invalid_item',
    });
    const tech = await s.owner.addMember('technician', 'Tia Tech');
    await tech.agent
      .post('/api/v1/catalog/price-books')
      .set(s.h)
      .send({ name: 'Sneaky' })
      .expect(403);
    const { rows } = await sql.query(
      `select action from audit_events where organization_id = $1 and entity_type = 'price_book'`,
      [s.owner.organizationId],
    );
    expect(rows.map((r) => r.action)).toEqual(['price_book.created']);
  });
});
