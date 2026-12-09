import { and, asc, isNull, lte, sql } from 'drizzle-orm';
import type { Database, DbExecutor } from './client.js';
import { outboxEvents } from './schema/index.js';

export interface OutboxEventInput {
  organizationId: string;
  /** Domain event name from PRD 15.1, e.g. "quote.sent". */
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payload?: Record<string, unknown>;
  schemaVersion?: number;
}

export type OutboxEvent = typeof outboxEvents.$inferSelect;

/** Writes a domain event in the caller's transaction (transactional outbox, PRD 10.4). */
export async function enqueueOutboxEvent(
  db: DbExecutor,
  input: OutboxEventInput,
): Promise<{ id: string }> {
  const [row] = await db
    .insert(outboxEvents)
    .values({
      organizationId: input.organizationId,
      eventType: input.eventType,
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId,
      payload: input.payload ?? {},
      schemaVersion: input.schemaVersion ?? 1,
    })
    .returning({ id: outboxEvents.id });
  return row!;
}

/** Exponential backoff with full jitter, capped at one hour. */
export function outboxRetryDelayMs(attempts: number, random: () => number = Math.random): number {
  const ceiling = Math.min(60 * 60 * 1000, 1000 * 2 ** Math.min(attempts, 20));
  return Math.floor(random() * ceiling);
}

export interface RelayResult {
  published: number;
  failed: number;
}

/**
 * Claims up to `limit` due events with FOR UPDATE SKIP LOCKED (safe with several worker
 * instances), publishes each and records the outcome. Publishing must be idempotent on the event
 * id: if the commit fails after a publish, the event is published again on the next pass.
 */
export async function relayOutboxBatch(
  db: Database,
  options: { limit: number; publish: (event: OutboxEvent) => Promise<void> },
): Promise<RelayResult> {
  return db.transaction(async (tx) => {
    const due = await tx
      .select()
      .from(outboxEvents)
      .where(and(isNull(outboxEvents.publishedAt), lte(outboxEvents.availableAt, sql`now()`)))
      .orderBy(asc(outboxEvents.availableAt), asc(outboxEvents.id))
      .limit(options.limit)
      .for('update', { skipLocked: true });

    const result: RelayResult = { published: 0, failed: 0 };
    for (const event of due) {
      try {
        await options.publish(event);
        await tx
          .update(outboxEvents)
          .set({ publishedAt: sql`now()`, attempts: event.attempts + 1, lastError: null })
          .where(sql`${outboxEvents.id} = ${event.id}`);
        result.published += 1;
      } catch (error) {
        const attempts = event.attempts + 1;
        const delayMs = outboxRetryDelayMs(attempts);
        await tx
          .update(outboxEvents)
          .set({
            attempts,
            lastError: String(error instanceof Error ? error.message : error).slice(0, 2000),
            availableAt: sql`now() + make_interval(secs => ${delayMs / 1000})`,
          })
          .where(sql`${outboxEvents.id} = ${event.id}`);
        result.failed += 1;
      }
    }
    return result;
  });
}
