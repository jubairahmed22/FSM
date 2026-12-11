import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[QUO-006] optional items chosen by the customer at approval', () => {
  let app: INestApplication;
  let sql: pg.Client;
  const { ownerWithOrg } = fixtures(
    () => app,
    () => sql,
  );
  const anonymous = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createTestApp();
    sql = new pg.Client({ connectionString: inject('databaseUrls').migrator });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.end();
    await app.close();
  });

  const line = (name: string, unitPrice: string, extra: object = {}) => ({
    itemType: 'service',
    name,
    quantity: '1',
    unitPrice,
    taxTreatment: 'taxable',
    ...extra,
  });

  /** A sent quote: base 100, options 40 (taxable) and 25 (exempt), tax 10%. */
  async function sentQuote() {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Olga', lastName: 'Option' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '2 Choice Rd', city: 'York', countryCode: 'GB' })
        .expect(201)
    ).body;
    const quote = (
      await owner.agent
        .post('/api/v1/quotes')
        .set(h)
        .send({
          customerId: customer.id,
          serviceLocationId: location.id,
          title: 'Boiler swap',
          taxRate: '10',
          lines: [
            line('New boiler', '100'),
            line('Smart thermostat', '40', { optional: true }),
            line('Annual service plan', '25', { optional: true, taxTreatment: 'exempt' }),
          ],
        })
        .expect(201)
    ).body;
    const at = (path = '') => `/api/v1/quotes/${quote.id}${path}`;
    const sent = (
      await owner.agent.post(at('/send')).set(h).send({ version: quote.version }).expect(200)
    ).body;
    return {
      owner,
      h,
      at,
      draft: quote,
      quote: sent.quote,
      token: (sent.customerUrl as string).split('#')[1]!,
    };
  }

  it('keeps optional lines out of the quote totals and marks them on the issued revision', async () => {
    const s = await sentQuote();
    expect(s.draft.totals).toEqual({
      subtotal: '100.00',
      discount: '0.00',
      tax: '10.00',
      total: '110.00',
    });
    expect(s.draft.lines.map((l: { optional: boolean }) => l.optional)).toEqual([
      false,
      true,
      true,
    ]);
    expect(s.draft.lines[1].lineTotal).toBe('40.00');
    const view = (await anonymous().post('/api/v1/public/quotes/view').send({ token: s.token }))
      .body;
    expect(view.document.lines.map((l: { optional: boolean }) => l.optional)).toEqual([
      false,
      true,
      true,
    ]);
    expect(view.document.totals.total).toBe('110.00');
  });

  it('records the chosen options and the accepted total, and the job gets only those lines', async () => {
    const s = await sentQuote();
    const respond = (body: object) =>
      anonymous()
        .post('/api/v1/public/quotes/respond')
        .send({ token: s.token, revision: 1, action: 'approve', name: 'Olga', ...body });

    // Only optional lines of this revision, each once.
    for (const selectedOptions of [[0], [3], [1, 1]]) {
      const bad = await respond({ selectedOptions }).expect(422);
      expect(bad.body.errors[0]).toMatchObject({ path: 'body.selectedOptions' });
    }
    await anonymous()
      .post('/api/v1/public/quotes/respond')
      .send({
        token: s.token,
        revision: 1,
        action: 'decline',
        name: 'Olga',
        selectedOptions: [1],
      })
      .expect(422);

    const approved = await respond({ selectedOptions: [1] }).expect(200);
    // 100 + 40 taxable, 10% tax.
    expect(approved.body.response).toMatchObject({
      action: 'approved',
      selectedOptions: [1],
      acceptedTotal: '154.00',
    });
    const quote = (await s.owner.agent.get(s.at()).set(s.h).expect(200)).body;
    expect(quote.responses[0]).toMatchObject({ selectedOptions: [1], acceptedTotal: '154.00' });
    const audit = await sql.query(
      `select metadata from audit_events where entity_id = $1 and action = 'quote.approved'`,
      [quote.id],
    );
    expect(audit.rows[0].metadata).toMatchObject({
      selectedOptions: [1],
      acceptedTotal: '154.00',
    });

    const job = (
      await s.owner.agent
        .post(s.at('/convert-to-job'))
        .set(s.h)
        .send({ version: quote.version })
        .expect(201)
    ).body;
    expect(job.lines.map((l: { name: string }) => l.name)).toEqual([
      'New boiler',
      'Smart thermostat',
    ]);
    expect(job.totals.total).toBe('154.00');
  });

  it('approving without options keeps the base total, and a discount cannot be optional', async () => {
    const s = await sentQuote();
    const approved = await anonymous()
      .post('/api/v1/public/quotes/respond')
      .send({ token: s.token, revision: 1, action: 'approve', name: 'Olga' })
      .expect(200);
    expect(approved.body.response).toMatchObject({ selectedOptions: [], acceptedTotal: '110.00' });

    const bad = await s.owner.agent
      .post('/api/v1/quotes')
      .set(s.h)
      .send({
        customerId: s.quote.customer.id,
        serviceLocationId: s.quote.serviceLocation.id,
        title: 'Bad discount',
        lines: [line('Work', '50'), line('Promo', '5', { itemType: 'discount', optional: true })],
      })
      .expect(422);
    expect(bad.body.errors[0].path).toBe('body.lines.1.optional');
  });
});
