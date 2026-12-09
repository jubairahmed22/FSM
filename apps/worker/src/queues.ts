import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import type { OutboxEvent } from '@fsm/database';

/** Domain events relayed from the transactional outbox (PRD 15.1). */
export const DOMAIN_EVENTS_QUEUE = 'domain-events';

/** Job payload: the minimal event envelope (PRD 9.4). Consumers reload state from the database. */
export interface DomainEventJob {
  eventId: string;
  eventType: string;
  schemaVersion: number;
  organizationId: string;
  aggregateType: string;
  aggregateId: string;
  occurredAt: string;
  payload: Record<string, unknown>;
}

export function createRedis(url: string): Redis {
  // BullMQ workers require maxRetriesPerRequest: null for blocking commands.
  return new Redis(url, { maxRetriesPerRequest: null });
}

export function toJob(event: OutboxEvent): DomainEventJob {
  return {
    eventId: event.id,
    eventType: event.eventType,
    schemaVersion: event.schemaVersion,
    organizationId: event.organizationId,
    aggregateType: event.aggregateType,
    aggregateId: event.aggregateId,
    occurredAt: event.occurredAt.toISOString(),
    payload: event.payload,
  };
}

/**
 * Publishes an outbox event. `jobId` = event id makes publishing idempotent: BullMQ ignores an
 * add for a job id it already holds, so a relay retry after a failed commit cannot duplicate it.
 */
export function createDomainEventPublisher(queue: Queue<DomainEventJob>) {
  return async (event: OutboxEvent) => {
    await queue.add(event.eventType, toJob(event), {
      jobId: event.id,
      attempts: 10,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: { age: 7 * 24 * 3600 },
      removeOnFail: { age: 30 * 24 * 3600 },
    });
  };
}
