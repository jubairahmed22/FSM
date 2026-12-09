import type { Job } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { Mailer } from './email/mailer.js';
import { invitationEmail } from './email/templates.js';
import type { DomainEventJob } from './queues.js';

export type DomainEventHandler = (job: DomainEventJob, logger: Logger) => Promise<void>;

const InvitationEmailPayload = z.object({
  to: z.email(),
  organizationDisplayName: z.string(),
  inviterName: z.string(),
  roleName: z.string(),
  expiresAt: z.iso.datetime({ offset: true }),
  acceptUrl: z.url(),
});

/** Remembers sent emails for a week so a redelivered event does not email twice. */
const SENT_TTL_SECONDS = 7 * 24 * 60 * 60;

export interface HandlerDependencies {
  mailer: Mailer;
  redis: Pick<Redis, 'set' | 'del'>;
}

/**
 * Handlers by event type. Each handler must be idempotent on `eventId` and must act only on the
 * organization the event belongs to (PRD 11.2). Events without a handler are acknowledged.
 */
export function createHandlers({ mailer, redis }: HandlerDependencies) {
  const handlers: Partial<Record<string, DomainEventHandler>> = {
    'invitation.email_requested': async (event, log) => {
      const payload = InvitationEmailPayload.parse(event.payload);
      const key = `fsm:email-sent:${event.eventId}`;
      // Claim first; release the claim if sending fails so the retry can send.
      const claimed = await redis.set(key, '1', 'EX', SENT_TTL_SECONDS, 'NX');
      if (claimed !== 'OK') {
        log.info('invitation email already sent; skipped');
        return;
      }
      try {
        await mailer.send(invitationEmail(payload));
      } catch (error) {
        await redis.del(key);
        throw error;
      }
      // Never log the address or link (PRD 11.1).
      log.info({ invitationId: event.aggregateId }, 'invitation email sent');
    },
  };
  return handlers;
}

export function createDomainEventProcessor(
  logger: Logger,
  handlers: Partial<Record<string, DomainEventHandler>>,
) {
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
