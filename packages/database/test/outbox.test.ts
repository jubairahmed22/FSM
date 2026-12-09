import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { v7 as uuidv7 } from 'uuid';
import type { DatabaseHandle } from '../src/client.js';
import {
  enqueueOutboxEvent,
  outboxRetryDelayMs,
  relayOutboxBatch,
  type OutboxEvent,
} from '../src/outbox.js';
import { createDatabase } from '../src/client.js';
import { withTenant } from '../src/tenant.js';
import { appDatabase, connectAs, setContext, unique, urls } from './helpers.js';

describe('transactional outbox', () => {
  // Events are written by the API role inside tenant context and relayed by the worker role.
  let handle: DatabaseHandle;
  let relay: DatabaseHandle;
  let app: pg.Client;
  let orgId: string;

  beforeAll(async () => {
    handle = appDatabase();
    relay = createDatabase({ url: urls().worker, applicationName: 'fsm-test-relay' });
    app = await connectAs('app');
    orgId = uuidv7();
    await setContext(app, orgId);
    await app.query(
      `insert into organizations (id, name, display_name, slug, country_code, default_currency, timezone, locale)
       values ($1, 'Outbox Co', 'Outbox Co', $2, 'US', 'USD', 'UTC', 'en-US')`,
      [orgId, unique('outbox').toLowerCase()],
    );
  });
  beforeEach(async () => {
    // Drain anything left by earlier tests so each test sees only its own events.
    await relayOutboxBatch(relay.db, { limit: 1000, publish: async () => {} });
  });
  afterAll(async () => {
    await app.end();
    await handle.close();
    await relay.close();
  });

  const enqueue = () =>
    withTenant(handle.db, { organizationId: orgId }, (tx) =>
      enqueueOutboxEvent(tx, {
        organizationId: orgId,
        eventType: 'test.happened',
        aggregateType: 'organization',
        aggregateId: orgId,
        payload: { n: 1 },
      }),
    );

  it('publishes each due event once and marks it published', async () => {
    const { id } = await enqueue();
    const seen: OutboxEvent[] = [];
    const first = await relayOutboxBatch(relay.db, {
      limit: 10,
      publish: async (e) => void seen.push(e),
    });
    const second = await relayOutboxBatch(relay.db, {
      limit: 10,
      publish: async (e) => void seen.push(e),
    });
    expect(first).toEqual({ published: 1, failed: 0 });
    expect(second).toEqual({ published: 0, failed: 0 });
    expect(seen.map((e) => e.id)).toEqual([id]);
    const { rows } = await app.query(
      'select published_at, attempts from outbox_events where id = $1',
      [id],
    );
    expect(rows[0].published_at).toBeInstanceOf(Date);
    expect(rows[0].attempts).toBe(1);
  });

  it('records failures and backs off instead of retrying immediately', async () => {
    const { id } = await enqueue();
    const failed = await relayOutboxBatch(relay.db, {
      limit: 10,
      publish: async () => {
        throw new Error('queue unavailable');
      },
    });
    expect(failed).toEqual({ published: 0, failed: 1 });
    const { rows } = await app.query(
      'select published_at, attempts, last_error, available_at > now() as delayed from outbox_events where id = $1',
      [id],
    );
    expect(rows[0]).toMatchObject({
      published_at: null,
      attempts: 1,
      last_error: 'queue unavailable',
    });
    // Make it due again and confirm a later pass publishes it.
    await app.query('update outbox_events set available_at = now() where id = $1', [id]);
    expect(await relayOutboxBatch(relay.db, { limit: 10, publish: async () => {} })).toEqual({
      published: 1,
      failed: 0,
    });
  });

  it('lets concurrent relays claim disjoint events (SKIP LOCKED)', async () => {
    for (let i = 0; i < 6; i++) await enqueue();
    const other = createDatabase({ url: urls().worker, applicationName: 'fsm-test-relay-2' });
    const seen: string[] = [];
    const publish = async (e: OutboxEvent) => {
      seen.push(e.id);
      await new Promise((r) => setTimeout(r, 25));
    };
    try {
      const results = await Promise.all([
        relayOutboxBatch(relay.db, { limit: 3, publish }),
        relayOutboxBatch(other.db, { limit: 3, publish }),
      ]);
      expect(results.reduce((n, r) => n + r.published, 0)).toBe(6);
      expect(new Set(seen).size).toBe(seen.length);
    } finally {
      await other.close();
    }
  });

  it('caps retry delay at one hour', () => {
    expect(outboxRetryDelayMs(1, () => 0.999)).toBeLessThan(2000);
    expect(outboxRetryDelayMs(50, () => 0.999)).toBeLessThanOrEqual(3_600_000);
  });
});
