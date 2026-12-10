import type { Job } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { Mailer } from './email/mailer.js';
import { invitationEmail, invoiceEmail, quoteEmail, shareEmail } from './email/templates.js';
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

const QuoteEmailPayload = z.object({
  to: z.email(),
  organizationDisplayName: z.string(),
  quoteNumber: z.string(),
  title: z.string(),
  total: z.string(),
  expiryDate: z.iso.date(),
  viewUrl: z.url(),
});

const InvoiceEmailPayload = z.object({
  to: z.email(),
  organizationDisplayName: z.string(),
  invoiceNumber: z.string(),
  title: z.string(),
  balance: z.string(),
  dueDate: z.iso.date(),
  viewUrl: z.url(),
});

const ShareEmailPayload = z.object({
  to: z.email(),
  organizationDisplayName: z.string(),
  title: z.string(),
  kind: z.enum(['report', 'gallery']),
  expiresAt: z.iso.datetime({ offset: true }),
  hasPasscode: z.boolean(),
  viewUrl: z.url(),
});

/** Remembers sent emails for a week so a redelivered event does not email twice. */
const SENT_TTL_SECONDS = 7 * 24 * 60 * 60;

export interface HandlerDependencies {
  mailer: Mailer;
  redis: Pick<Redis, 'set' | 'del'>;
  /** Verifies uploads and makes derivatives (PRD v1.1 C.10). */
  processMedia?: DomainEventHandler;
  /** Renders photo report revisions to PDF (VIS-021). */
  renderReport?: DomainEventHandler;
}

/**
 * Handlers by event type. Each handler must be idempotent on `eventId` and must act only on the
 * organization the event belongs to (PRD 11.2). Events without a handler are acknowledged.
 */
export function createHandlers({ mailer, redis, processMedia, renderReport }: HandlerDependencies) {
  /** Sends at most once per event: claim first, release the claim if sending fails. */
  async function sendOnce(
    event: DomainEventJob,
    log: Logger,
    email: Parameters<Mailer['send']>[0],
    label: string,
  ) {
    const key = `fsm:email-sent:${event.eventId}`;
    const claimed = await redis.set(key, '1', 'EX', SENT_TTL_SECONDS, 'NX');
    if (claimed !== 'OK') {
      log.info(`${label} email already sent; skipped`);
      return;
    }
    try {
      await mailer.send(email);
    } catch (error) {
      await redis.del(key);
      throw error;
    }
    // Never log the address or link (PRD 11.1).
    log.info({ aggregateId: event.aggregateId }, `${label} email sent`);
  }

  const handlers: Partial<Record<string, DomainEventHandler>> = {
    'invitation.email_requested': (event, log) =>
      sendOnce(
        event,
        log,
        invitationEmail(InvitationEmailPayload.parse(event.payload)),
        'invitation',
      ),
    'quote.email_requested': (event, log) =>
      sendOnce(event, log, quoteEmail(QuoteEmailPayload.parse(event.payload)), 'quote'),
    'invoice.email_requested': (event, log) =>
      sendOnce(event, log, invoiceEmail(InvoiceEmailPayload.parse(event.payload)), 'invoice'),
    'share.email_requested': (event, log) =>
      sendOnce(event, log, shareEmail(ShareEmailPayload.parse(event.payload)), 'share'),
    ...(processMedia ? { 'media.uploaded': processMedia } : {}),
    ...(renderReport ? { 'report.render_requested': renderReport } : {}),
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
