import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[FIN-008] progress invoices reconciled against the job value', () => {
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

  /** A job worth 1000.00 before tax: 600 taxable at 20% and 400 exempt, 1120.00 in all. */
  async function setup() {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Paul', lastName: 'Progress' })
        .expect(201)
    ).body;
    const location = (
      await owner.agent
        .post(`/api/v1/customers/${customer.id}/locations`)
        .set(h)
        .send({ line1: '7 Stage Rd', city: 'Leeds', countryCode: 'GB' })
        .expect(201)
    ).body;
    const job = (
      await owner.agent
        .post('/api/v1/jobs')
        .set(h)
        .send({
          customerId: customer.id,
          serviceLocationId: location.id,
          title: 'Extension',
          taxRate: '20',
          lines: [
            {
              itemType: 'service',
              name: 'Building work',
              quantity: '1',
              unitPrice: '600',
              taxTreatment: 'taxable',
            },
            {
              itemType: 'material',
              name: 'Zero-rated materials',
              quantity: '1',
              unitPrice: '400',
              taxTreatment: 'exempt',
            },
          ],
        })
        .expect(201)
    ).body;
    const bill = (body: object) =>
      owner.agent.post(`/api/v1/jobs/${job.id}/invoices`).set(h).send(body);
    const issue = (invoice: { id: string; version: number }) =>
      owner.agent
        .post(`/api/v1/invoices/${invoice.id}/issue`)
        .set(h)
        .send({ version: invoice.version })
        .expect(200);
    return { owner, h, job, bill, issue };
  }

  it('bills shares of the job and deducts them on the final invoice, so the job is billed once', async () => {
    const s = await setup();
    const first = (await s.bill({ progress: { type: 'percent', percent: '30' } }).expect(201)).body;
    expect(first).toMatchObject({
      progress: true,
      title: 'Extension (progress 1)',
      lines: [
        {
          name: `Progress billing: 30% of job ${s.job.number}`,
          description: 'Taxable part',
          unitPrice: '180',
          taxTreatment: 'taxable',
        },
        { description: 'Non-taxable part', unitPrice: '120', taxTreatment: 'exempt' },
      ],
      totals: { subtotal: '300.00', tax: '36.00', total: '336.00' },
    });

    // Visits cannot be invoiced separately once progress billing has started.
    const visit = await s.bill({ visitId: '00000000-0000-7000-8000-000000000000' });
    expect([409, 422]).toContain(visit.status);
    const over = await s.bill({ progress: { type: 'amount', amount: '700.01' } }).expect(422);
    expect(over.body.errors[0]).toMatchObject({
      path: 'body.progress.amount',
      code: 'exceeds_job_value',
      message: 'At most 700.00 (before tax) of the job is left to bill',
    });
    const both = await s.bill({ visitId: first.id, progress: { type: 'percent', percent: '5' } });
    expect(both.status).toBe(422);

    // The final invoice waits for every progress invoice to be issued.
    const early = await s.bill({}).expect(409);
    expect(early.body.code).toBe('progress_not_issued');
    await s.issue(first);
    const second = (await s.bill({ progress: { type: 'amount', amount: '200' } }).expect(201)).body;
    expect(second.totals).toMatchObject({ subtotal: '200.00', tax: '24.00', total: '224.00' });
    await s.issue(second);

    const final = (await s.bill({}).expect(201)).body;
    expect(final.progress).toBe(false);
    expect(
      final.lines.map((l: { name: string; lineTotal: string }) => [l.name, l.lineTotal]),
    ).toEqual([
      ['Building work', '600.00'],
      ['Zero-rated materials', '400.00'],
      [`Less progress invoice ${first.number}`, '-180.00'],
      [`Less progress invoice ${first.number}`, '-120.00'],
      [`Less progress invoice ${second.number}`, '-120.00'],
      [`Less progress invoice ${second.number}`, '-80.00'],
    ]);
    // 1120 in all: 336 + 224 billed before, 560 now.
    expect(final.totals).toMatchObject({
      subtotal: '1000.00',
      discount: '500.00',
      tax: '60.00',
      total: '560.00',
    });

    const after = await s.bill({ progress: { type: 'percent', percent: '10' } }).expect(409);
    expect(after.body.code).toBe('already_invoiced');
    const voidProgress = await s.owner.agent
      .post(`/api/v1/invoices/${first.id}/void`)
      .set(s.h)
      .send({ version: first.version + 1, reason: 'Wrong amount' });
    expect(voidProgress.status).toBe(409);
    expect(voidProgress.body.code).toBe('progress_in_final');

    // Voiding the final draft lets the progress invoices be corrected again.
    await s.owner.agent
      .post(`/api/v1/invoices/${final.id}/void`)
      .set(s.h)
      .send({ version: final.version, reason: 'Redo' })
      .expect(200);
    const listed = (
      await s.owner.agent.get(`/api/v1/invoices?jobId=${s.job.id}&status=all`).set(s.h).expect(200)
    ).body.data;
    expect(listed.filter((i: { progress: boolean }) => i.progress)).toHaveLength(2);
  });

  it('refuses progress billing next to visit invoices and on a job with no value', async () => {
    const s = await setup();
    const start = new Date(Date.now() + 86_400_000);
    const booked = (
      await s.owner.agent
        .post(`/api/v1/jobs/${s.job.id}/visits`)
        .set(s.h)
        .send({
          startAt: start.toISOString(),
          endAt: new Date(start.getTime() + 3_600_000).toISOString(),
        })
        .expect(201)
    ).body;
    await s.bill({ visitId: booked.visits[0].id }).expect(201);
    const mixed = await s.bill({ progress: { type: 'percent', percent: '50' } }).expect(409);
    expect(mixed.body.code).toBe('already_invoiced');

    const empty = (
      await s.owner.agent
        .post('/api/v1/jobs')
        .set(s.h)
        .send({
          customerId: s.job.customer.id,
          serviceLocationId: s.job.serviceLocation.id,
          title: 'Unpriced',
        })
        .expect(201)
    ).body;
    const none = await s.owner.agent
      .post(`/api/v1/jobs/${empty.id}/invoices`)
      .set(s.h)
      .send({ progress: { type: 'percent', percent: '50' } })
      .expect(409);
    expect(none.body.code).toBe('job_has_no_value');
  });
});
