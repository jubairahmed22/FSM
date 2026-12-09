import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[CAT-001][CAT-002][CAT-003] service catalog', () => {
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

  it('creates categories and items of every type with decimal-safe prices', async () => {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const category = await owner.agent
      .post('/api/v1/catalog/categories')
      .set(h)
      .send({ name: 'Boiler service' })
      .expect(201);
    expect(category.body).toMatchObject({ name: 'Boiler service', status: 'active', itemCount: 0 });

    const items = [
      {
        itemType: 'service',
        name: 'Annual service',
        unit: 'each',
        unitPrice: '89.00',
        internalCost: '35.5',
        defaultDurationMinutes: 60,
      },
      { itemType: 'material', name: 'Copper pipe', unit: 'm', unitPrice: '4.125000' },
      { itemType: 'fee', name: 'Call-out fee', unitPrice: '45', taxTreatment: 'exempt' },
      { itemType: 'discount', name: 'Loyalty discount', unitPrice: '10' },
    ];
    for (const item of items) {
      const res = await owner.agent
        .post('/api/v1/catalog/items')
        .set(h)
        .send({ ...item, categoryId: category.body.id });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
    const list = await owner.agent.get('/api/v1/catalog/items').set(h).expect(200);
    expect(list.body.data.map((i: { name: string }) => i.name)).toEqual([
      'Annual service',
      'Call-out fee',
      'Copper pipe',
      'Loyalty discount',
    ]);
    const pipe = list.body.data.find((i: { name: string }) => i.name === 'Copper pipe');
    expect(pipe).toMatchObject({ unitPrice: '4.125', unit: 'm', categoryName: 'Boiler service' });
    const service = list.body.data.find((i: { name: string }) => i.name === 'Annual service');
    expect(service).toMatchObject({ unitPrice: '89', internalCost: '35.5' });

    const categories = await owner.agent.get('/api/v1/catalog/categories').set(h).expect(200);
    expect(categories.body.data[0].itemCount).toBe(4);
  });

  it('rejects float-looking, negative and over-precise amounts', async () => {
    const owner = await ownerWithOrg();
    for (const unitPrice of ['1e3', '-5', '1.1234567', 'abc']) {
      const res = await owner.agent
        .post('/api/v1/catalog/items')
        .set('X-Organization-Id', owner.organizationId)
        .send({ itemType: 'service', name: 'X', unitPrice })
        .expect(422);
      expect(res.body.errors[0].path).toBe('body.unitPrice');
    }
    // C-6: tax is calculated, not a line type.
    await owner.agent
      .post('/api/v1/catalog/items')
      .set('X-Organization-Id', owner.organizationId)
      .send({ itemType: 'tax', name: 'VAT', unitPrice: '20' })
      .expect(422);
  });

  it('hides internal cost from members who cannot manage pricing', async () => {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const item = await owner.agent
      .post('/api/v1/catalog/items')
      .set(h)
      .send({ itemType: 'service', name: 'Repair', unitPrice: '120', internalCost: '40' })
      .expect(201);
    const dispatcher = await owner.addMember('dispatcher');
    const seen = await dispatcher.agent
      .get(`/api/v1/catalog/items/${item.body.id}`)
      .set(h)
      .expect(200);
    expect(seen.body).not.toHaveProperty('internalCost');
    expect(seen.body.unitPrice).toBe('120');
    await dispatcher.agent
      .post('/api/v1/catalog/items')
      .set(h)
      .send({ itemType: 'service', name: 'Nope', unitPrice: '1' })
      .expect(403);
  });

  it('archives without deleting; archived categories cannot take new items; versions guard edits', async () => {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const category = await owner.agent
      .post('/api/v1/catalog/categories')
      .set(h)
      .send({ name: 'Drains' })
      .expect(201);
    await owner.agent
      .post('/api/v1/catalog/categories')
      .set(h)
      .send({ name: 'Drains' })
      .expect(409);
    const item = await owner.agent
      .post('/api/v1/catalog/items')
      .set(h)
      .send({ itemType: 'service', name: 'Unblock', unitPrice: '60', categoryId: category.body.id })
      .expect(201);

    const archived = await owner.agent
      .patch(`/api/v1/catalog/items/${item.body.id}`)
      .set(h)
      .send({ status: 'archived', version: item.body.version })
      .expect(200);
    expect(archived.body.status).toBe('archived');
    const active = await owner.agent.get('/api/v1/catalog/items').set(h).expect(200);
    expect(active.body.data).toHaveLength(0);
    const all = await owner.agent.get('/api/v1/catalog/items?status=all').set(h).expect(200);
    expect(all.body.data).toHaveLength(1);

    await owner.agent
      .patch(`/api/v1/catalog/items/${item.body.id}`)
      .set(h)
      .send({ unitPrice: '70', version: item.body.version })
      .expect(409);

    await owner.agent
      .patch(`/api/v1/catalog/categories/${category.body.id}`)
      .set(h)
      .send({ status: 'archived', version: category.body.version })
      .expect(200);
    const res = await owner.agent
      .post('/api/v1/catalog/items')
      .set(h)
      .send({ itemType: 'service', name: 'New', unitPrice: '1', categoryId: category.body.id })
      .expect(422);
    expect(res.body.errors[0].path).toBe('body.categoryId');

    const runtime = new pg.Client({ connectionString: inject('databaseUrls').app });
    await runtime.connect();
    const deleted = await runtime
      .query(`delete from catalog_items where id = $1`, [item.body.id])
      .catch((e: { code?: string }) => e.code);
    await runtime.end();
    expect(deleted).toBe('42501');
  });

  it('cannot use another organization’s category', async () => {
    const a = await ownerWithOrg();
    const b = await ownerWithOrg();
    const category = await a.agent
      .post('/api/v1/catalog/categories')
      .set('X-Organization-Id', a.organizationId)
      .send({ name: 'Private' })
      .expect(201);
    await b.agent
      .post('/api/v1/catalog/items')
      .set('X-Organization-Id', b.organizationId)
      .send({ itemType: 'service', name: 'X', unitPrice: '1', categoryId: category.body.id })
      .expect(422);
  });
});
