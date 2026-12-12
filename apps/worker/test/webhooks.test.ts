import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import pg from 'pg';
import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { v7 as uuidv7 } from 'uuid';
import {
  createDatabase,
  loadDataKey,
  recordAuditEvent,
  sealSecret,
  verifyWebhookSignature,
  withTenant,
  type DatabaseHandle,
} from '@fsm/database';
import { createWebhookFanOut } from '../src/webhooks/fan-out.js';
import { dispatchWebhookBatch } from '../src/webhooks/dispatcher.js';

const logger = pino({ level: 'silent' });
const key = loadDataKey(undefined, false);
const SECRET = 'whsec_test_current';
const OLD_SECRET = 'whsec_test_previous';

interface Received {
  headers: IncomingMessage['headers'];
  body: string;
}

describe('webhook fan-out and delivery (VIS-032)', () => {
  let database: DatabaseHandle;
  let sql: pg.Client;
  let server: Server;
  let baseUrl: string;
  let orgId: string;
  const received: Received[] = [];
  /** Status codes to answer with, in order; 200 once exhausted. */
  let answers: number[] = [];

  const options = () => ({
    db: database.db,
    key,
    batchSize: 10,
    timeoutMs: 2000,
    allowPrivateNetwork: true,
    logger,
    random: () => 0.5,
  });

  const addEndpoint = async (eventTypes: string[], path = '/hook', previous = false) => {
    const id = uuidv7();
    await sql.query(
      `insert into webhook_endpoints (id, organization_id, url, event_types, secret_sealed, secret_hint,
         previous_secret_sealed, previous_secret_expires_at)
       values ($1, $2, $3, $4, $5, '…rent', $6, $7)`,
      [
        id,
        orgId,
        `${baseUrl}${path}`,
        eventTypes,
        sealSecret(SECRET, key),
        previous ? sealSecret(OLD_SECRET, key) : null,
        previous ? new Date(Date.now() + 3600_000) : null,
      ],
    );
    return id;
  };

  const deliveries = async () =>
    (
      await sql.query(
        `select id, endpoint_id, event_id, event_type, status, attempts, last_status_code, next_attempt_at, body
           from webhook_deliveries where organization_id = $1 order by id`,
        [orgId],
      )
    ).rows;

  const makeDue = () =>
    sql.query(
      `update webhook_deliveries set next_attempt_at = now() where organization_id = $1 and status = 'pending'`,
      [orgId],
    );

  beforeAll(async () => {
    database = createDatabase({
      url: inject('databaseUrls').worker,
      applicationName: 'fsm-worker-test',
    });
    sql = new pg.Client({ connectionString: inject('databaseUrls').migrator });
    await sql.connect();
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        received.push({ headers: req.headers, body });
        res.statusCode = answers.shift() ?? 200;
        res.end(res.statusCode === 200 ? 'ok' : 'nope');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  beforeEach(async () => {
    // The dispatcher serves every tenant: settle what earlier tests left pending.
    await sql.query(
      `update webhook_deliveries set status = 'failed', next_attempt_at = null where status = 'pending'`,
    );
    received.length = 0;
    answers = [];
    orgId = uuidv7();
    await sql.query(
      `insert into organizations (id, name, display_name, slug, country_code, default_currency, timezone, locale)
       values ($1, 'Hook Co', 'Hook Co', $2, 'US', 'USD', 'UTC', 'en-US')`,
      [orgId, `hook-${orgId}`],
    );
  });

  afterAll(async () => {
    server.close();
    await sql.end();
    await database.close();
  });

  it('queues an event only for subscribed audited actions and fans it out idempotently', async () => {
    const customers = await addEndpoint(['customer.created']);
    await addEndpoint(['invoice.issued']);
    const customerId = uuidv7();
    await withTenant(database.db, { organizationId: orgId }, async (tx) => {
      await recordAuditEvent(tx, {
        organizationId: orgId,
        actor: { type: 'system' },
        action: 'customer.created',
        entityType: 'customer',
        entityId: customerId,
        metadata: { number: 'C-1', name: 'not sent' },
      });
      // Not subscribed by any endpoint: no outbox row.
      await recordAuditEvent(tx, {
        organizationId: orgId,
        actor: { type: 'system' },
        action: 'payment.recorded',
        entityType: 'payment',
        entityId: uuidv7(),
      });
    });
    const outbox = (
      await sql.query(
        `select * from outbox_events where organization_id = $1 and event_type = 'webhook.event'`,
        [orgId],
      )
    ).rows;
    expect(outbox).toHaveLength(1);
    expect(outbox[0].payload).toEqual({
      type: 'customer.created',
      object: { type: 'customer', id: customerId, number: 'C-1' },
      actor: { type: 'system' },
    });

    const job = {
      eventId: outbox[0].id,
      eventType: 'webhook.event',
      schemaVersion: 1,
      organizationId: orgId,
      aggregateType: 'customer',
      aggregateId: customerId,
      occurredAt: outbox[0].occurred_at.toISOString(),
      payload: outbox[0].payload,
    };
    const fanOut = createWebhookFanOut(database.db);
    await fanOut(job, logger);
    await fanOut(job, logger); // redelivered job: no duplicate
    const rows = await deliveries();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      endpoint_id: customers,
      event_id: outbox[0].id,
      status: 'pending',
    });
    expect(rows[0].body).toMatchObject({
      id: outbox[0].id,
      type: 'customer.created',
      schema_version: 1,
      organization_id: orgId,
      data: { object: { id: customerId } },
    });
  });

  it('signs with every valid secret, retries with backoff and stops after the last attempt', async () => {
    const endpointId = await addEndpoint(['job.created'], '/hook', true);
    const eventId = uuidv7();
    await sql.query(
      `insert into webhook_deliveries (id, organization_id, endpoint_id, event_id, event_type, body, max_attempts, next_attempt_at)
       values ($1, $2, $3, $4, 'job.created', $5, 3, now())`,
      [uuidv7(), orgId, endpointId, eventId, JSON.stringify({ id: eventId, type: 'job.created' })],
    );
    answers = [500, 503, 500];

    await dispatchWebhookBatch(options());
    let [row] = await deliveries();
    expect(row).toMatchObject({ status: 'pending', attempts: 1, last_status_code: 500 });
    // 30 s ± jitter (random 0.5 → exactly 30 s).
    const delay = row.next_attempt_at.getTime() - Date.now();
    expect(delay).toBeGreaterThan(25_000);
    expect(delay).toBeLessThan(31_000);
    // Not due yet: nothing is sent.
    await dispatchWebhookBatch(options());
    expect(received).toHaveLength(1);

    const first = received[0]!;
    expect(first.headers['fsm-event-id']).toBe(eventId);
    expect(first.headers['fsm-event-type']).toBe('job.created');
    const signature = String(first.headers['fsm-signature']);
    expect(signature.match(/v1=/g)).toHaveLength(2);
    expect(verifyWebhookSignature(signature, first.body, SECRET)).toBe(true);
    expect(verifyWebhookSignature(signature, first.body, OLD_SECRET)).toBe(true);
    expect(verifyWebhookSignature(signature, first.body, 'whsec_wrong')).toBe(false);
    expect(verifyWebhookSignature(signature, `${first.body} `, SECRET)).toBe(false);
    // A replayed capture is rejected once it is older than the tolerance.
    expect(
      verifyWebhookSignature(signature, first.body, SECRET, {
        now: Math.floor(Date.now() / 1000) + 301,
      }),
    ).toBe(false);

    await makeDue();
    await dispatchWebhookBatch(options());
    await makeDue();
    await dispatchWebhookBatch(options());
    [row] = await deliveries();
    expect(row).toMatchObject({
      status: 'failed',
      attempts: 3,
      last_status_code: 500,
      next_attempt_at: null,
    });
    const attempts = (
      await sql.query(
        `select attempt, status_code, response_excerpt from webhook_delivery_attempts where delivery_id = $1 order by attempt`,
        [row.id],
      )
    ).rows;
    expect(attempts.map((a) => [a.attempt, a.status_code])).toEqual([
      [1, 500],
      [2, 503],
      [3, 500],
    ]);
    expect(attempts[0].response_excerpt).toBe('nope');
    // Every retry carried the same event id.
    expect(new Set(received.map((r) => r.headers['fsm-event-id']))).toEqual(new Set([eventId]));
  });

  it('marks success on 2xx and fails paused endpoints and unreachable hosts without crashing', async () => {
    const ok = await addEndpoint(['job.created']);
    const paused = await addEndpoint(['job.created']);
    await sql.query(`update webhook_endpoints set enabled = false where id = $1`, [paused]);
    const dead = uuidv7();
    await sql.query(
      `insert into webhook_endpoints (id, organization_id, url, event_types, secret_sealed, secret_hint)
       values ($1, $2, 'http://127.0.0.1:1/closed', '{job.created}', $3, '…x')`,
      [dead, orgId, sealSecret(SECRET, key)],
    );
    for (const endpointId of [ok, paused, dead]) {
      await sql.query(
        `insert into webhook_deliveries (id, organization_id, endpoint_id, event_id, event_type, body, max_attempts, next_attempt_at)
         values ($1, $2, $3, $4, 'job.created', '{}', 8, now())`,
        [uuidv7(), orgId, endpointId, uuidv7()],
      );
    }
    await dispatchWebhookBatch(options());
    const rows = await deliveries();
    const by = (id: string) => rows.find((r) => r.endpoint_id === id);
    expect(by(ok)).toMatchObject({
      status: 'succeeded',
      last_status_code: 200,
      next_attempt_at: null,
    });
    expect(by(paused)).toMatchObject({ status: 'failed', attempts: 1 });
    expect(by(dead)).toMatchObject({ status: 'pending', attempts: 1, last_status_code: null });
    expect(received).toHaveLength(1);
  });

  it('refuses private targets when private networks are not allowed', async () => {
    const endpointId = await addEndpoint(['job.created']);
    await sql.query(
      `insert into webhook_deliveries (id, organization_id, endpoint_id, event_id, event_type, body, max_attempts, next_attempt_at)
       values ($1, $2, $3, $4, 'job.created', '{}', 1, now())`,
      [uuidv7(), orgId, endpointId, uuidv7()],
    );
    await dispatchWebhookBatch({ ...options(), allowPrivateNetwork: false });
    const [row] = await deliveries();
    expect(row.status).toBe('failed');
    expect(received).toHaveLength(0);
    const [attempt] = (
      await sql.query(`select error from webhook_delivery_attempts where delivery_id = $1`, [
        row.id,
      ])
    ).rows;
    expect(attempt.error).toMatch(/private network/);
  });
});
