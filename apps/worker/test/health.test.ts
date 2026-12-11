import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createDatabase, type DatabaseHandle } from '@fsm/database';
import { checkWorkerHealth, startHealthServer, type HealthOptions } from '../src/health.js';
import { createRedis } from '../src/queues.js';

const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';
const counts = { waiting: 0, active: 0, delayed: 0, failed: 2 };
const queue = { getJobCounts: async () => counts };
const redisUp = { ping: async () => 'PONG' as const };

/** A database that answers the backlog query with the given row, or is down. */
function fakeDatabase(row: { due: number; oldest: number; retrying: number } | 'down') {
  return {
    ping: async () => {
      if (row === 'down') throw new Error('connect ECONNREFUSED');
    },
    db: { execute: async () => ({ rows: [row] }) },
  } as unknown as DatabaseHandle;
}

describe('[PRD 17.3] worker health for monitoring', () => {
  it('is ready when the stores answer and the outbox keeps up; failed jobs are reported', async () => {
    const health = await checkWorkerHealth({
      database: fakeDatabase({ due: 3, oldest: 12, retrying: 1 }),
      redis: redisUp,
      queue,
      outboxStaleSeconds: 300,
    });
    expect(health).toEqual({
      status: 'ok',
      checks: {
        database: 'ok',
        redis: 'ok',
        outbox: { due: 3, oldestDueSeconds: 12, retrying: 1 },
        queue: counts,
      },
      problems: [],
    });
  });

  it('is not ready when the relay falls behind, the database is down or Redis hangs', async () => {
    const stale = await checkWorkerHealth({
      database: fakeDatabase({ due: 40, oldest: 900, retrying: 0 }),
      redis: redisUp,
      queue,
      outboxStaleSeconds: 300,
    });
    expect(stale.status).toBe('not_ready');
    expect(stale.problems).toEqual([
      'The oldest unpublished event has waited 900 s (limit 300 s).',
    ]);

    const down = await checkWorkerHealth({
      database: fakeDatabase('down'),
      redis: { ping: () => new Promise<'PONG'>(() => undefined) },
      queue,
      outboxStaleSeconds: 300,
      timeoutMs: 50,
    });
    expect(down).toMatchObject({
      status: 'not_ready',
      checks: { database: 'down', redis: 'down', outbox: null, queue: null },
      problems: ['The database is unreachable.', 'Redis is unreachable.'],
    });
  });

  describe('against the real stores', () => {
    let database: DatabaseHandle;
    const redis = createRedis(REDIS_URL);
    let options: HealthOptions;

    beforeAll(() => {
      database = createDatabase({
        url: inject('databaseUrls').worker,
        applicationName: 'fsm-worker-health-test',
      });
      options = { database, redis, queue, outboxStaleSeconds: 86_400 };
    });
    afterAll(async () => {
      redis.disconnect();
      await database.close();
    });

    it('reads the outbox as the worker role and serves live and ready over HTTP', async () => {
      const health = await checkWorkerHealth(options);
      expect(health.checks.database).toBe('ok');
      expect(health.checks.redis).toBe('ok');
      expect(health.checks.outbox).toEqual({
        due: expect.any(Number),
        oldestDueSeconds: expect.any(Number),
        retrying: expect.any(Number),
      });

      const server = startHealthServer(options, 0);
      await new Promise((r) => server.once('listening', r));
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      try {
        expect((await fetch(`${base}/health/live`)).status).toBe(200);
        const ready = await fetch(`${base}/health/ready`);
        expect(ready.headers.get('cache-control')).toBe('no-store');
        expect(await ready.json()).toMatchObject({ checks: { database: 'ok', redis: 'ok' } });
        expect((await fetch(`${base}/anything-else`)).status).toBe(404);
        expect((await fetch(`${base}/health/live`, { method: 'POST' })).status).toBe(405);
      } finally {
        server.close();
      }
    });
  });
});
