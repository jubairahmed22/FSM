import type { INestApplication } from '@nestjs/common';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { WEBHOOK_EVENT_TYPES } from '@fsm/domain';
import { WEBHOOK_AUDIT_ACTIONS, loadDataKey, openSecret } from '@fsm/database';
import { fixtures } from './fixtures.js';
import { createTestApp } from './helpers.js';

describe('[VIS-032] outbound webhooks', () => {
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

  const webhookOutbox = async (organizationId: string) =>
    (
      await sql.query(
        `select payload from outbox_events where organization_id = $1 and event_type = 'webhook.event' order by id`,
        [organizationId],
      )
    ).rows.map((r) => r.payload as { type: string; object: { id: string } });

  it('raises every subscribable event from an audited action', () => {
    const raised = new Set(Object.values(WEBHOOK_AUDIT_ACTIONS));
    expect([...raised].sort()).toEqual([...WEBHOOK_EVENT_TYPES].sort());
  });

  it('creates endpoints with a one-time sealed secret and queues subscribed events only', async () => {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };

    for (const [body, path] of [
      [{ url: 'not a url', eventTypes: ['customer.created'] }, 'url'],
      [{ url: 'https://example.test/hook', eventTypes: [] }, 'eventTypes'],
      [{ url: 'https://example.test/hook', eventTypes: ['customer.deleted'] }, 'eventTypes'],
      [{ url: 'https://user:pw@example.test/hook', eventTypes: ['customer.created'] }, 'url'],
    ] as const) {
      const res = await owner.agent.post('/api/v1/webhooks').set(h).send(body).expect(422);
      expect(JSON.stringify(res.body)).toContain(path);
    }

    const created = await owner.agent
      .post('/api/v1/webhooks')
      .set(h)
      .send({
        url: 'https://hooks.example.test/fsm',
        description: 'ERP sync',
        eventTypes: ['customer.created', 'customer.created', 'invoice.issued'],
      })
      .expect(201);
    const { endpoint, secret } = created.body as {
      endpoint: { id: string; secretHint: string; eventTypes: string[]; enabled: boolean };
      secret: string;
    };
    expect(secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);
    expect(endpoint).toMatchObject({
      description: 'ERP sync',
      eventTypes: ['customer.created', 'invoice.issued'],
      enabled: true,
      secretHint: `…${secret.slice(-4)}`,
      deliveries: { pending: 0, failed: 0, succeeded: 0 },
      lastDelivery: null,
    });
    // Sealed at rest; never readable through the API again.
    const [stored] = (
      await sql.query(`select secret_sealed from webhook_endpoints where id = $1`, [endpoint.id])
    ).rows;
    expect(stored.secret_sealed).toMatch(/^v1\./);
    expect(stored.secret_sealed).not.toContain(secret.slice(6));
    expect(openSecret(stored.secret_sealed, loadDataKey(undefined, false))).toBe(secret);
    const read = await owner.agent.get(`/api/v1/webhooks/${endpoint.id}`).set(h).expect(200);
    expect(JSON.stringify(read.body)).not.toContain(secret);
    const listed = await owner.agent.get('/api/v1/webhooks').set(h).expect(200);
    expect(listed.body.data.map((e: { id: string }) => e.id)).toEqual([endpoint.id]);

    const customer = async (lastName: string) =>
      (
        await owner.agent
          .post('/api/v1/customers')
          .set(h)
          .send({ customerType: 'individual', firstName: 'Pat', lastName })
          .expect(201)
      ).body as { id: string };
    const first = await customer('Hooked');
    let queued = await webhookOutbox(owner.organizationId);
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      type: 'customer.created',
      object: { type: 'customer', id: first.id },
      actor: { type: 'user' },
    });

    // Paused: nothing is queued.
    const paused = await owner.agent
      .patch(`/api/v1/webhooks/${endpoint.id}`)
      .set(h)
      .send({ enabled: false })
      .expect(200);
    expect(paused.body.enabled).toBe(false);
    await customer('Quiet');
    queued = await webhookOutbox(owner.organizationId);
    expect(queued).toHaveLength(1);
    await owner.agent
      .post(`/api/v1/webhooks/${endpoint.id}/test`)
      .set(h)
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('webhook_disabled'));

    // Resumed but no longer subscribed to customers.
    await owner.agent
      .patch(`/api/v1/webhooks/${endpoint.id}`)
      .set(h)
      .send({ enabled: true, eventTypes: ['invoice.issued'] })
      .expect(200);
    await customer('Unsubscribed');
    expect(await webhookOutbox(owner.organizationId)).toHaveLength(1);

    const actions = (
      await sql.query(
        `select action, metadata from audit_events where organization_id = $1 and entity_type = 'webhook_endpoint' order by occurred_at, id`,
        [owner.organizationId],
      )
    ).rows;
    expect(actions.map((a) => a.action)).toEqual([
      'webhook.created',
      'webhook.disabled',
      'webhook.updated',
    ]);
    expect(JSON.stringify(actions)).not.toContain(secret);
  });

  it('rotates secrets with an overlap, sends test events and replays deliveries', async () => {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const { endpoint, secret } = (
      await owner.agent
        .post('/api/v1/webhooks')
        .set(h)
        .send({ url: 'http://127.0.0.1:9/hook', eventTypes: ['job.completed'] })
        .expect(201)
    ).body as { endpoint: { id: string; secretHint: string }; secret: string };

    const rotated = await owner.agent
      .post(`/api/v1/webhooks/${endpoint.id}/rotate-secret`)
      .set(h)
      .expect(200);
    expect(rotated.body.secret).not.toBe(secret);
    expect(rotated.body.endpoint.secretHint).toBe(`…${rotated.body.secret.slice(-4)}`);
    const overlapHours =
      (new Date(rotated.body.endpoint.previousSecretExpiresAt).getTime() - Date.now()) / 3_600_000;
    expect(overlapHours).toBeGreaterThan(23.9);
    expect(overlapHours).toBeLessThanOrEqual(24);
    const [row] = (
      await sql.query(`select previous_secret_sealed from webhook_endpoints where id = $1`, [
        endpoint.id,
      ])
    ).rows;
    expect(openSecret(row.previous_secret_sealed, loadDataKey(undefined, false))).toBe(secret);

    const test = await owner.agent.post(`/api/v1/webhooks/${endpoint.id}/test`).set(h).expect(201);
    expect(test.body).toMatchObject({
      endpointId: endpoint.id,
      endpointUrl: 'http://127.0.0.1:9/hook',
      eventType: 'webhook.test',
      status: 'pending',
      attempts: 0,
      maxAttempts: 1,
    });
    const deliveryId = test.body.id as string;
    await owner.agent
      .post(`/api/v1/webhook-deliveries/${deliveryId}/replay`)
      .set(h)
      .expect(409)
      .expect((r) => expect(r.body.code).toBe('delivery_pending'));

    // What the worker records after a failed attempt.
    await sql.query(
      `update webhook_deliveries set status = 'failed', attempts = 1, last_status_code = 502,
         last_error = 'HTTP 502', last_attempt_at = now(), next_attempt_at = null where id = $1`,
      [deliveryId],
    );
    await sql.query(
      `insert into webhook_delivery_attempts (id, organization_id, delivery_id, attempt, duration_ms, status_code, error, response_excerpt)
       values (gen_random_uuid(), $1, $2, 1, 87, 502, 'HTTP 502', 'Bad gateway')`,
      [owner.organizationId, deliveryId],
    );
    const failed = await owner.agent
      .get(`/api/v1/webhook-deliveries?status=failed&endpointId=${endpoint.id}`)
      .set(h)
      .expect(200);
    expect(failed.body.data.map((d: { id: string }) => d.id)).toEqual([deliveryId]);
    expect(
      (await owner.agent.get('/api/v1/webhook-deliveries?status=succeeded').set(h).expect(200)).body
        .data,
    ).toEqual([]);
    const summary = await owner.agent.get(`/api/v1/webhooks/${endpoint.id}`).set(h).expect(200);
    expect(summary.body.deliveries).toEqual({ pending: 0, failed: 1, succeeded: 0 });
    expect(summary.body.lastDelivery.status).toBe('failed');

    const detail = await owner.agent
      .get(`/api/v1/webhook-deliveries/${deliveryId}`)
      .set(h)
      .expect(200);
    expect(detail.body.body).toMatchObject({
      id: test.body.eventId,
      type: 'webhook.test',
      schema_version: 1,
      organization_id: owner.organizationId,
    });
    expect(detail.body.attemptLog).toEqual([
      expect.objectContaining({
        attempt: 1,
        statusCode: 502,
        durationMs: 87,
        responseExcerpt: 'Bad gateway',
      }),
    ]);

    const replayed = await owner.agent
      .post(`/api/v1/webhook-deliveries/${deliveryId}/replay`)
      .set(h)
      .expect(200);
    expect(replayed.body).toMatchObject({
      status: 'pending',
      eventId: test.body.eventId,
      attempts: 1,
      maxAttempts: 9,
      replayCount: 1,
    });

    // Pagination is newest first by cursor.
    await owner.agent.post(`/api/v1/webhooks/${endpoint.id}/test`).set(h).expect(201);
    await owner.agent.post(`/api/v1/webhooks/${endpoint.id}/test`).set(h).expect(201);
    const page1 = await owner.agent.get('/api/v1/webhook-deliveries?limit=2').set(h).expect(200);
    expect(page1.body.data).toHaveLength(2);
    const page2 = await owner.agent
      .get(`/api/v1/webhook-deliveries?limit=2&cursor=${page1.body.nextCursor}`)
      .set(h)
      .expect(200);
    expect(page2.body.data.map((d: { id: string }) => d.id)).toEqual([deliveryId]);
    expect(page2.body.nextCursor).toBeNull();

    const actions = (
      await sql.query(
        `select action from audit_events where organization_id = $1 and entity_type = 'webhook_endpoint' order by occurred_at, id`,
        [owner.organizationId],
      )
    ).rows.map((r) => r.action);
    expect(actions).toEqual([
      'webhook.created',
      'webhook.secret_rotated',
      'webhook.test_sent',
      'webhook.delivery_replayed',
      'webhook.test_sent',
      'webhook.test_sent',
    ]);
  });

  it('is owner/admin only and tenant-scoped', async () => {
    const owner = await ownerWithOrg();
    const h = { 'X-Organization-Id': owner.organizationId };
    const { endpoint } = (
      await owner.agent
        .post('/api/v1/webhooks')
        .set(h)
        .send({ url: 'https://hooks.example.test/a', eventTypes: ['quote.approved'] })
        .expect(201)
    ).body as { endpoint: { id: string } };
    const admin = await owner.addMember('admin');
    await admin.agent.get('/api/v1/webhooks').set(h).expect(200);
    for (const role of ['dispatcher', 'finance', 'technician']) {
      const member = await owner.addMember(role);
      await member.agent.get('/api/v1/webhooks').set(h).expect(403);
      await member.agent.get('/api/v1/webhook-deliveries').set(h).expect(403);
    }
    const other = await ownerWithOrg('Other Owner');
    await other.agent
      .get(`/api/v1/webhooks/${endpoint.id}`)
      .set({ 'X-Organization-Id': other.organizationId })
      .expect(404);
  });
});
