import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[CRM-006] [CFG-002] custom fields', () => {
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
    const field = (body: object) => owner.agent.post('/api/v1/custom-fields').set(h).send(body);
    return { owner, h, field };
  }

  it('validates definitions and customer values, keeping history through archive and option changes', async () => {
    const { owner, h, field } = await setup();
    const gate = (
      await field({ entity: 'customer', type: 'text', label: 'Gate code', required: true }).expect(
        201,
      )
    ).body;
    expect(gate).toMatchObject({
      type: 'text',
      visibility: 'office',
      status: 'active',
      version: 1,
    });
    await field({ entity: 'customer', type: 'text', label: 'gate CODE' })
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('custom_field_label_taken'));
    await field({ entity: 'customer', type: 'select', label: 'Size' }).expect(422);
    await field({
      entity: 'customer',
      type: 'number',
      label: 'Floors',
      options: [{ label: 'x' }],
    }).expect(422);
    const size = (
      await field({
        entity: 'customer',
        type: 'select',
        label: 'Property size',
        options: [{ label: 'Small home' }, { label: 'Large home' }],
      }).expect(201)
    ).body;
    expect(size.options).toEqual([
      { key: 'small_home', label: 'Small home', archived: false },
      { key: 'large_home', label: 'Large home', archived: false },
    ]);
    const since = (
      await field({ entity: 'customer', type: 'date', label: 'Customer since' }).expect(201)
    ).body;

    // Required on create; values are typed.
    const create = (body: object) =>
      owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({ customerType: 'individual', firstName: 'Cy', lastName: 'Custom', ...body });
    const missing = await create({}).expect(422);
    expect(missing.body.errors).toEqual([
      expect.objectContaining({ path: `body.customFields.${gate.id}`, code: 'required' }),
    ]);
    const bad = await create({
      customFields: { [gate.id]: '42', [size.id]: 'huge', [since.id]: '2026-13-01' },
    }).expect(422);
    expect(bad.body.errors.map((e: { code: string }) => e.code).sort()).toEqual([
      'invalid_date',
      'invalid_option',
    ]);
    const customer = (
      await create({
        customFields: { [gate.id]: ' 4321 ', [size.id]: 'large_home', [since.id]: '2020-05-01' },
      }).expect(201)
    ).body;
    expect(customer.customFields).toEqual({
      [gate.id]: '4321',
      [size.id]: 'large_home',
      [since.id]: '2020-05-01',
    });

    // A required field cannot be cleared; other fields can, and untouched ones stay.
    const patch = (body: object, version: number) =>
      owner.agent
        .patch(`/api/v1/customers/${customer.id}`)
        .set(h)
        .send({ version, ...body });
    await patch({ customFields: { [gate.id]: null } }, customer.version).expect(422);
    const cleared = (
      await patch({ customFields: { [since.id]: null } }, customer.version).expect(200)
    ).body;
    expect(cleared.customFields).toEqual({ [gate.id]: '4321', [size.id]: 'large_home' });
    const audit = await sql.query(
      `select metadata from audit_events where entity_id = $1 and action = 'customer.updated'`,
      [customer.id],
    );
    expect(audit.rows[0].metadata.customFields).toEqual({
      [since.id]: { from: '2020-05-01', to: null },
    });

    // Options cannot disappear; archived ones stay on records that hold them.
    const editField = (id: string, body: object) =>
      owner.agent.patch(`/api/v1/custom-fields/${id}`).set(h).send(body);
    await editField(size.id, { version: 1, options: [size.options[0]] })
      .expect(422)
      .expect((r) => expect(r.body.errors[0].message).toMatch(/Archive/));
    const size2 = (
      await editField(size.id, {
        version: 1,
        options: [
          { ...size.options[0], label: 'Small' },
          { ...size.options[1], archived: true },
          { label: 'Estate' },
        ],
      }).expect(200)
    ).body;
    expect(size2.options.map((o: { key: string }) => o.key)).toEqual([
      'small_home',
      'large_home',
      'estate',
    ]);
    const other = (
      await create({
        lastName: 'Other',
        customFields: { [gate.id]: '1', [size.id]: 'large_home' },
      }).expect(422)
    ).body;
    expect(other.errors[0].code).toBe('invalid_option');
    // The holder can still save it unchanged.
    await patch({ customFields: { [size.id]: 'large_home' } }, cleared.version).expect(200);

    // Archiving hides the field from writes but keeps the value; restoring brings it back.
    await editField(gate.id, { version: 1, status: 'archived' }).expect(200);
    const list = await owner.agent.get('/api/v1/custom-fields?entity=customer').set(h).expect(200);
    expect(list.body.data.map((f: { label: string }) => f.label)).toEqual([
      'Property size',
      'Customer since',
    ]);
    const noGate = (await create({ lastName: 'NoGate' }).expect(201)).body;
    expect(noGate.customFields).toEqual({});
    const kept = await owner.agent.get(`/api/v1/customers/${customer.id}`).set(h).expect(200);
    expect(kept.body.customFields[gate.id]).toBe('4321');
    await patch({ customFields: { [gate.id]: 'x' } }, kept.body.version)
      .expect(422)
      .expect((r) => expect(r.body.errors[0].code).toBe('unknown_field'));
    await editField(gate.id, { version: 2, status: 'active' }).expect(200);
    const actions = await sql.query(
      `select action from audit_events where entity_id = $1 order by occurred_at`,
      [gate.id],
    );
    expect(actions.rows.map((r) => r.action)).toEqual([
      'custom_field.created',
      'custom_field.archived',
      'custom_field.restored',
    ]);
    await editField(gate.id, { version: 1, label: 'Stale' }).expect(409);
  });

  it('puts job fields on jobs and shows field-visible ones to the technician only', async () => {
    const { owner, h, field } = await setup();
    const tara = await owner.addMember('technician', 'Tara Tech');
    const permit = (
      await field({
        entity: 'job',
        type: 'text',
        label: 'Permit number',
        required: true,
        visibility: 'field',
      }).expect(201)
    ).body;
    const pets = (
      await field({
        entity: 'job',
        type: 'checkbox',
        label: 'Pets on site',
        visibility: 'field',
      }).expect(201)
    ).body;
    const margin = (
      await field({ entity: 'job', type: 'number', label: 'Target margin' }).expect(201)
    ).body;
    // Technicians cannot manage fields but can read the definitions.
    await tara.agent
      .post('/api/v1/custom-fields')
      .set(h)
      .send({ entity: 'job', type: 'text', label: 'Nope' })
      .expect(403);
    await tara.agent.get('/api/v1/custom-fields?entity=job').set(h).expect(200);

    const customer = (
      await owner.agent
        .post('/api/v1/customers')
        .set(h)
        .send({
          customerType: 'individual',
          firstName: 'Jo',
          lastName: 'Job',
          location: { line1: '1 Road', city: 'Leeds', countryCode: 'GB' },
        })
        .expect(201)
    ).body;
    const base = {
      customerId: customer.id,
      serviceLocationId: customer.locations[0].id,
      title: 'Install',
    };
    await owner.agent.post('/api/v1/jobs').set(h).send(base).expect(422);
    const job = (
      await owner.agent
        .post('/api/v1/jobs')
        .set(h)
        .send({
          ...base,
          customFields: { [permit.id]: 'P-77', [pets.id]: true, [margin.id]: 0.35 },
        })
        .expect(201)
    ).body;
    expect(job.customFields).toEqual({ [permit.id]: 'P-77', [pets.id]: true, [margin.id]: '0.35' });
    const updated = (
      await owner.agent
        .patch(`/api/v1/jobs/${job.id}`)
        .set(h)
        .send({ version: job.version, customFields: { [pets.id]: false } })
        .expect(200)
    ).body;
    expect(updated.customFields[pets.id]).toBe(false);

    const booked = await owner.agent
      .post(`/api/v1/jobs/${job.id}/visits`)
      .set(h)
      .send({
        startAt: new Date(Date.now() + 3_600_000).toISOString(),
        endAt: new Date(Date.now() + 7_200_000).toISOString(),
        assigneeIds: [tara.userId],
        override: { reason: 'Test window' },
      })
      .expect(201);
    const visitId = booked.body.visits[0].id;
    const visit = await tara.agent.get(`/api/v1/field/visits/${visitId}`).set(h).expect(200);
    expect(visit.body.job.customFields).toEqual([
      { id: permit.id, label: 'Permit number', value: 'P-77' },
      { id: pets.id, label: 'Pets on site', value: 'No' },
    ]);
  });
});
