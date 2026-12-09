import type { Job } from 'bullmq';
import type { Logger } from 'pino';
import type { DomainEventJob } from './queues.js';

export type DomainEventHandler = (job: DomainEventJob, logger: Logger) => Promise<void>;

/**
 * Handlers by event type. Each handler must be idempotent on `eventId` and must reload and
 * re-check organization context before acting (PRD 11.2). Email, timeline and webhook consumers
 * are added with their epics (EPIC-11 onwards); until then events are acknowledged and logged.
 */
export const HANDLERS: Partial<Record<string, DomainEventHandler>> = {};

export function createDomainEventProcessor(logger: Logger, handlers = HANDLERS) {
  return async (job: Job<DomainEventJob>) => {
    const event = job.data;
    const handler = handlers[event.eventType];
    const log = logger.child({
      eventId: event.eventId,
      eventType: event.eventType,
      organizationId: event.organizationId,
    });
    if (!handler) {
      log.debug('no consumer registered; acknowledged');
      return;
    }
    await handler(event, log);
  };
}
