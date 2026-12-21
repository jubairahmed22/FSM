import type { Job } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { z } from 'zod';
import { WEBHOOK_OUTBOX_EVENT } from '@fsm/database';
import type { Mailer } from './email/mailer.js';
import {
  invitationEmail,
  invoiceEmail,
  quoteEmail,
  newRequestEmail,
  paymentReceiptEmail,
  paymentReceivedEmail,
  quoteApprovalEmail,
  collaboratorCommentEmail,
  collaboratorReplyEmail,
  quoteResponseEmail,
  refundUpdateEmail,
  portalSignInEmail,
  collaboratorInvitationEmail,
  requestAcknowledgementEmail,
  reviewRequestEmail,
  shareEmail,
  testEmail,
  visitCustomerEmail,
  visitStaffEmail,
} from './email/templates.js';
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

const VisitEmailPayload = z.object({
  to: z.email(),
  kind: z.enum([
    'scheduled',
    'rescheduled',
    'unscheduled',
    'cancelled',
    'assigned',
    'unassigned',
    'reminder',
  ]),
  organizationDisplayName: z.string(),
  jobNumber: z.string(),
  jobTitle: z.string(),
  location: z.string(),
  when: z.string().nullable(),
  recipientName: z.string().optional(),
  jobUrl: z.url().optional(),
  visitUrl: z.url().optional(),
  instructions: z.string().optional(),
  preferencesUrl: z.url().optional(),
});

const QuoteResponseEmailPayload = z.object({
  to: z.email(),
  organizationDisplayName: z.string(),
  recipientName: z.string(),
  quoteNumber: z.string(),
  title: z.string(),
  action: z.enum(['approved', 'changes_requested', 'declined']),
  signerName: z.string(),
  comment: z.string().nullable(),
  quoteUrl: z.url(),
});

const RefundUpdateEmailPayload = z.object({
  to: z.email(),
  organizationDisplayName: z.string(),
  recipientName: z.string(),
  event: z.enum(['approval_needed', 'rejected', 'failed']),
  invoiceNumber: z.string(),
  amount: z.string(),
  currency: z.string(),
  requestedByName: z.string().nullable(),
  detail: z.string(),
  invoiceUrl: z.url(),
});

const PaymentShared = {
  to: z.email(),
  organizationDisplayName: z.string(),
  invoiceNumber: z.string(),
  title: z.string(),
  amount: z.string(),
  method: z.string(),
  receivedOn: z.string(),
  balance: z.string(),
  paidInFull: z.boolean(),
};

const PaymentReceiptPayload = z.object({ ...PaymentShared, customerName: z.string() });

const PaymentReceivedPayload = z.object({
  ...PaymentShared,
  recipientName: z.string(),
  customerName: z.string(),
  invoiceUrl: z.url(),
});

const NewRequestPayload = z.object({
  to: z.email(),
  organizationDisplayName: z.string(),
  recipientName: z.string(),
  requestNumber: z.string(),
  title: z.string(),
  customerName: z.string(),
  customerEmail: z.string(),
  customerPhone: z.string(),
  requestUrl: z.url(),
});

const QuoteApprovalPayload = z.object({
  to: z.email(),
  organizationDisplayName: z.string(),
  recipientName: z.string(),
  requesterName: z.string(),
  quoteNumber: z.string(),
  title: z.string(),
  total: z.string(),
  quoteUrl: z.url(),
});

const CollaboratorCommentPayload = z.object({
  to: z.email(),
  organizationDisplayName: z.string(),
  recipientName: z.string(),
  projectName: z.string(),
  collaborationUrl: z.url(),
});

const CollaboratorReplyPayload = z.object({
  to: z.email(),
  organizationDisplayName: z.string(),
  recipientName: z.string(),
  collaboratorName: z.string(),
  projectName: z.string(),
  excerpt: z.string(),
  projectUrl: z.url(),
});

const TestEmailPayload = z.object({
  to: z.email(),
  organizationDisplayName: z.string(),
  recipientName: z.string(),
});

const RequestAcknowledgementPayload = z.object({
  to: z.email(),
  organizationDisplayName: z.string(),
  customerName: z.string(),
  requestNumber: z.string(),
  title: z.string(),
  preferredDate: z.string().nullable(),
  preferredWindow: z.string().nullable(),
  preferencesUrl: z.url().optional(),
});

const ReviewRequestPayload = z.object({
  to: z.email(),
  organizationDisplayName: z.string(),
  customerName: z.string(),
  reviewUrl: z.url({ protocol: /^https$/ }),
  preferencesUrl: z.url().optional(),
});

const PortalSignInPayload = z.object({
  to: z.email(),
  organizationDisplayName: z.string(),
  links: z.array(z.object({ customerName: z.string(), url: z.url() })).min(1),
  expiresMinutes: z.int().positive(),
});

const CollaboratorInvitationPayload = z.object({
  to: z.email(),
  organizationDisplayName: z.string(),
  inviterName: z.string(),
  projectName: z.string(),
  capabilities: z.array(z.string()),
  expiresAt: z.iso.datetime({ offset: true }),
  acceptUrl: z.url(),
});

const MessageRef = z.object({ messageId: z.uuid().optional() });

/** Outcome of one delivery attempt, written to the organization's delivery log. */
export type DeliveryOutcome = { status: 'sent' } | { status: 'failed'; error: string };
export type RecordDelivery = (
  event: DomainEventJob,
  messageId: string,
  outcome: DeliveryOutcome,
) => Promise<void>;

/** Error text for the delivery log, with anything shaped like an address removed (PRD 11.1). */
export const deliveryError = (error: unknown) =>
  (error instanceof Error ? error.message : String(error))
    .replace(/[^\s@<>"']+@[^\s@<>"']+/g, '[address]')
    .slice(0, 500);

/** Remembers sent emails for a week so a redelivered event does not email twice. */
const SENT_TTL_SECONDS = 7 * 24 * 60 * 60;

export interface HandlerDependencies {
  mailer: Mailer;
  redis: Pick<Redis, 'set' | 'del'>;
  /** Verifies uploads and makes derivatives (PRD v1.1 C.10). */
  processMedia?: DomainEventHandler;
  /** Makes the blurred copies customers see of marked-up photos (VIS-009). */
  redactMedia?: DomainEventHandler;
  /** Renders photo report revisions to PDF (VIS-021). */
  renderReport?: DomainEventHandler;
  /** Makes the logo copies of watermarked gallery links (VIS-010). */
  watermarkShare?: DomainEventHandler;
  /** Deletes the logo copies once a watermarked gallery link is off or expired (VIS-010). */
  removeShareWatermarks?: DomainEventHandler;
  /** Reads the text in photos (VIS-008). */
  scanText?: DomainEventHandler;
  /** Updates `notification_messages` after each attempt (NOT-001). */
  recordDelivery?: RecordDelivery;
  /** Creates webhook deliveries for subscribed endpoints (VIS-032). */
  fanOutWebhook?: DomainEventHandler;
}

/**
 * Handlers by event type. Each handler must be idempotent on `eventId` and must act only on the
 * organization the event belongs to (PRD 11.2). Events without a handler are acknowledged.
 */
export function createHandlers({
  mailer,
  redis,
  processMedia,
  redactMedia,
  renderReport,
  watermarkShare,
  removeShareWatermarks,
  scanText,
  recordDelivery,
  fanOutWebhook,
}: HandlerDependencies) {
  /** Sends at most once per event: claim first, release the claim if sending fails. */
  async function sendOnce(
    event: DomainEventJob,
    log: Logger,
    email: Parameters<Mailer['send']>[0],
    label: string,
  ) {
    const key = `fsm:email-sent:${event.eventId}`;
    const { messageId } = MessageRef.parse(event.payload);
    const record = async (outcome: DeliveryOutcome) => {
      if (!messageId || !recordDelivery) return;
      try {
        await recordDelivery(event, messageId, outcome);
      } catch (error) {
        // The email itself went (or failed) already; a log write must not resend it.
        log.error({ err: error, messageId }, 'could not record delivery');
      }
    };
    const claimed = await redis.set(key, '1', 'EX', SENT_TTL_SECONDS, 'NX');
    if (claimed !== 'OK') {
      log.info(`${label} email already sent; skipped`);
      await record({ status: 'sent' });
      return;
    }
    try {
      await mailer.send(email);
    } catch (error) {
      await redis.del(key);
      await record({ status: 'failed', error: deliveryError(error) });
      throw error;
    }
    await record({ status: 'sent' });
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
    'quote.response_email_requested': (event, log) =>
      sendOnce(
        event,
        log,
        quoteResponseEmail(QuoteResponseEmailPayload.parse(event.payload)),
        'quote response',
      ),
    'quote.approval_email_requested': (event, log) =>
      sendOnce(
        event,
        log,
        quoteApprovalEmail(QuoteApprovalPayload.parse(event.payload)),
        'quote approval',
      ),
    'collaborator.comment_email_requested': (event, log) =>
      sendOnce(
        event,
        log,
        collaboratorCommentEmail(CollaboratorCommentPayload.parse(event.payload)),
        'collaborator comment notice',
      ),
    'collaborator.reply_email_requested': (event, log) =>
      sendOnce(
        event,
        log,
        collaboratorReplyEmail(CollaboratorReplyPayload.parse(event.payload)),
        'collaborator reply notice',
      ),
    'refund.update_email_requested': (event, log) =>
      sendOnce(
        event,
        log,
        refundUpdateEmail(RefundUpdateEmailPayload.parse(event.payload)),
        'refund update',
      ),
    'payment.receipt_email_requested': (event, log) =>
      sendOnce(
        event,
        log,
        paymentReceiptEmail(PaymentReceiptPayload.parse(event.payload)),
        'payment receipt',
      ),
    'payment.received_email_requested': (event, log) =>
      sendOnce(
        event,
        log,
        paymentReceivedEmail(PaymentReceivedPayload.parse(event.payload)),
        'payment received',
      ),
    'request.received_email_requested': (event, log) =>
      sendOnce(event, log, newRequestEmail(NewRequestPayload.parse(event.payload)), 'new request'),
    'visit.staff_email_requested': (event, log) =>
      sendOnce(event, log, visitStaffEmail(VisitEmailPayload.parse(event.payload)), 'visit'),
    'visit.customer_email_requested': (event, log) =>
      sendOnce(
        event,
        log,
        visitCustomerEmail(VisitEmailPayload.parse(event.payload)),
        'customer visit',
      ),
    'request.acknowledgement_requested': (event, log) =>
      sendOnce(
        event,
        log,
        requestAcknowledgementEmail(RequestAcknowledgementPayload.parse(event.payload)),
        'request acknowledgement',
      ),
    'review.request_email_requested': (event, log) =>
      sendOnce(
        event,
        log,
        reviewRequestEmail(ReviewRequestPayload.parse(event.payload)),
        'review request',
      ),
    'portal.sign_in_requested': (event, log) =>
      sendOnce(
        event,
        log,
        portalSignInEmail(PortalSignInPayload.parse(event.payload)),
        'portal sign-in',
      ),
    'collaborator.invitation_email_requested': (event, log) =>
      sendOnce(
        event,
        log,
        collaboratorInvitationEmail(CollaboratorInvitationPayload.parse(event.payload)),
        'collaborator invitation',
      ),
    'notification.test_requested': (event, log) =>
      sendOnce(event, log, testEmail(TestEmailPayload.parse(event.payload)), 'test'),
    ...(processMedia ? { 'media.uploaded': processMedia } : {}),
    ...(redactMedia ? { 'media.redaction_requested': redactMedia } : {}),
    ...(renderReport ? { 'report.render_requested': renderReport } : {}),
    ...(watermarkShare ? { 'share_link.watermark_requested': watermarkShare } : {}),
    ...(removeShareWatermarks
      ? { 'share_link.watermarks_removal_requested': removeShareWatermarks }
      : {}),
    ...(scanText ? { 'media.text_scan_requested': scanText } : {}),
    ...(fanOutWebhook ? { [WEBHOOK_OUTBOX_EVENT]: fanOutWebhook } : {}),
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
