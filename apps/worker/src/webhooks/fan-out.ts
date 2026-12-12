import type { Logger } from 'pino';
import { z } from 'zod';
import { fanOutWebhookEvent, withTenant, type Database } from '@fsm/database';
import type { DomainEventJob } from '../queues.js';

const Payload = z.object({
  type: z.string(),
  object: z.record(z.string(), z.unknown()),
  actor: z.record(z.string(), z.unknown()),
});

/**
 * Turns a `webhook.event` outbox event into one pending delivery per subscribed endpoint
 * (VIS-032). The outbox event id becomes the webhook event id, so a redelivered job is a no-op.
 */
export function createWebhookFanOut(db: Database) {
  return async (event: DomainEventJob, log: Logger) => {
    const { type, object, actor } = Payload.parse(event.payload);
    const created = await withTenant(db, { organizationId: event.organizationId }, (tx) =>
      fanOutWebhookEvent(tx, {
        eventId: event.eventId,
        type,
        occurredAt: new Date(event.occurredAt),
        organizationId: event.organizationId,
        data: { object, actor },
      }),
    );
    log.info({ type, deliveries: created }, 'webhook event fanned out');
  };
}
