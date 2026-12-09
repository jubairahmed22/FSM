import { Queue, QueueEvents, Worker } from 'bullmq';
import pg from 'pg';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { v7 as uuidv7 } from 'uuid';
import {
  createDatabase,
  enqueueOutboxEvent,
  relayOutboxBatch,
  type DatabaseHandle,
} from '@fsm/database';
import { createDomainEventProcessor } from '../src/consumers.js';
import { runOutboxRelay } from '../src/outbox-relay.js';
import { createDomainEventPublisher, createRedis, type DomainEventJob } from '../src/queues.js';

const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';
const logger = pino({ level: 'silent' });

describe('outbox relay → domain-events queue', () => {
  // A unique queue per run keeps parallel CI jobs and local runs apart.
  const queueName = `domain-events-test-${process.pid}-${Date.now()}`;
  const redis = createRedis(REDIS_URL);
  let queue: Queue<DomainEventJob>;
  let database: DatabaseHandle;
  let sql: pg.Client;
  let orgId: string;

  const enqueue = (eventType = 'organization.created') =>
    enqueueOutboxEvent(database.db, {
      organizationId: orgId,
      eventType,
      aggregateType: 'organization',
      aggregateId: orgId,
      payload: { note: 'test' },
    });

  beforeAll(async () => {
    queue = new Queue<DomainEventJob>(queueName, { connection: redis });
    database = createDatabase({
      url: inject('databaseUrls').worker,
      applicationName: 'fsm-worker-test',
    });
    // Fixtures are written as the schema owner, which row-level security does not apply to.
    sql = new pg.Client({ connectionString: inject('databaseUrls').migrator });
    await sql.connect();
    orgId = uuidv7();
    await sql.query(
      `insert into organizations (id, name, display_name, slug, country_code, default_currency, timezone, locale)
       values ($1, 'Relay Co', 'Relay Co', $2, 'US', 'USD', 'UTC', 'en-US')`,
      [orgId, `relay-${process.pid}-${Date.now()}`],
    );
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await queue.close();
    redis.disconnect();
    await sql.end();
    await database.close();
  });

  it('publishes each outbox event as a job whose id is the event id', async () => {
    const { id } = await enqueue();
    const result = await relayOutboxBatch(database.db, {
      limit: 50,
      publish: createDomainEventPublisher(queue),
    });
    expect(result.published).toBeGreaterThanOrEqual(1);
    const job = await queue.getJob(id);
    expect(job?.name).toBe('organization.created');
    expect(job?.data).toMatchObject({
      eventId: id,
      organizationId: orgId,
      aggregateId: orgId,
      schemaVersion: 1,
    });
  });

  it('does not duplicate a job when the same event is published twice', async () => {
    const { id } = await enqueue();
    const publish = createDomainEventPublisher(queue);
    const [event] = await database.db.query.outboxEvents.findMany({
      where: (t, { eq }) => eq(t.id, id),
    });
    await publish(event!);
    await publish(event!);
    const jobs = await queue.getJobs(['waiting', 'delayed', 'active', 'completed']);
    expect(jobs.filter((j) => j.id === id)).toHaveLength(1);
  });

  it('runs until aborted and delivers events to a consumer', async () => {
    const received: string[] = [];
    const events = new QueueEvents(queueName, { connection: createRedis(REDIS_URL) });
    const worker = new Worker<DomainEventJob>(
      queueName,
      createDomainEventProcessor(logger, {
        'test.relayed': async (job) => {
          received.push(job.eventId);
        },
      }),
      { connection: createRedis(REDIS_URL) },
    );
    const controller = new AbortController();
    const loop = runOutboxRelay({
      db: database.db,
      publish: createDomainEventPublisher(queue),
      batchSize: 10,
      pollIntervalMs: 100,
      logger,
      signal: controller.signal,
    });
    try {
      const { id } = await enqueue('test.relayed');
      await expect.poll(() => received, { timeout: 10_000 }).toContain(id);
    } finally {
      controller.abort();
      await loop;
      await worker.close();
      await events.close();
    }
  });
});
