import { createServer, type Server } from 'node:http';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { sql, type DatabaseHandle } from '@fsm/database';

export interface HealthOptions {
  database: DatabaseHandle;
  redis: Pick<Redis, 'ping'>;
  queue: Pick<Queue, 'getJobCounts'>;
  /** Due outbox events older than this make the worker not ready: the relay is stuck. */
  outboxStaleSeconds: number;
  /** How long one check may take before it counts as down. */
  timeoutMs?: number;
}

/** Redis commands wait forever for a reconnect (BullMQ needs that), so checks need a deadline. */
function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timed out')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

export interface OutboxBacklog {
  /** Events due for publishing now. */
  due: number;
  /** Seconds the oldest due event has waited; 0 when nothing is due. */
  oldestDueSeconds: number;
  /** Unpublished events that failed at least once and wait for a retry. */
  retrying: number;
}

export interface WorkerHealth {
  status: 'ok' | 'not_ready';
  checks: {
    database: 'ok' | 'down';
    redis: 'ok' | 'down';
    outbox: OutboxBacklog | null;
    queue: Record<string, number> | null;
  };
  problems: string[];
}

async function outboxBacklog(database: DatabaseHandle): Promise<OutboxBacklog> {
  const result = await database.db.execute<{ due: number; oldest: number; retrying: number }>(sql`
    select
      count(*) filter (where available_at <= now())::int as due,
      coalesce(extract(epoch from now() - min(available_at) filter (where available_at <= now())), 0)::int as oldest,
      count(*) filter (where attempts > 0)::int as retrying
    from outbox_events where published_at is null`);
  const row = result.rows[0]!;
  return { due: row.due, oldestDueSeconds: row.oldest, retrying: row.retrying };
}

/**
 * What an operator or orchestrator needs to know about the worker: whether it can reach its
 * stores, and whether the outbox relay is keeping up. Queue counts are reported, not judged:
 * failed jobs are retried by BullMQ and shown in the delivery log and media status.
 */
export async function checkWorkerHealth(options: HealthOptions): Promise<WorkerHealth> {
  const problems: string[] = [];
  const ms = options.timeoutMs ?? 2000;
  let database: 'ok' | 'down' = 'ok';
  let outbox: OutboxBacklog | null = null;
  try {
    await within(options.database.ping(), ms);
    outbox = await within(outboxBacklog(options.database), ms);
  } catch {
    database = 'down';
    problems.push('The database is unreachable.');
  }
  let redis: 'ok' | 'down' = 'ok';
  let queue: Record<string, number> | null = null;
  try {
    await within(options.redis.ping(), ms);
    queue = await within(options.queue.getJobCounts('waiting', 'active', 'delayed', 'failed'), ms);
  } catch {
    redis = 'down';
    problems.push('Redis is unreachable.');
  }
  if (outbox && outbox.oldestDueSeconds > options.outboxStaleSeconds) {
    problems.push(
      `The oldest unpublished event has waited ${outbox.oldestDueSeconds} s (limit ${options.outboxStaleSeconds} s).`,
    );
  }
  return {
    status: problems.length === 0 ? 'ok' : 'not_ready',
    checks: { database, redis, outbox, queue },
    problems,
  };
}

/**
 * `GET /health/live` answers while the process runs; `GET /health/ready` runs the checks and
 * answers 503 when the worker cannot do its job. Nothing else is served.
 */
export function startHealthServer(options: HealthOptions, port: number): Server {
  const server = createServer((req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    if (req.method !== 'GET') return send(405, { status: 'method_not_allowed' });
    if (req.url === '/health/live') return send(200, { status: 'ok' });
    if (req.url === '/health/ready') {
      void checkWorkerHealth(options).then(
        (health) => send(health.status === 'ok' ? 200 : 503, health),
        () => send(503, { status: 'not_ready', problems: ['The health check failed.'] }),
      );
      return;
    }
    send(404, { status: 'not_found' });
  });
  server.listen(port);
  return server;
}
