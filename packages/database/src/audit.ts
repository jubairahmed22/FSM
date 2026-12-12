import { sql } from 'drizzle-orm';
import type { DbExecutor } from './client.js';
import { enqueueOutboxEvent } from './outbox.js';
import { auditEvents } from './schema/index.js';

export type AuditActor =
  { type: 'user'; userId: string } | { type: 'system' } | { type: 'customer' };

export interface RequestContext {
  requestId?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface AuditEventInput {
  organizationId: string;
  actor: AuditActor;
  /** Dotted verb, e.g. "organization.created". */
  action: string;
  entityType: string;
  entityId?: string | null;
  request?: RequestContext;
  metadata?: Record<string, unknown>;
}

// PRD 11.1: never log passwords, tokens, payment card data or secrets.
const FORBIDDEN_METADATA_KEY = /pass(word)?|secret|token|card|cvv|authorization|cookie/i;

function assertSafeMetadata(value: unknown, path = 'metadata'): void {
  if (value === null || typeof value !== 'object') return;
  for (const [key, nested] of Object.entries(value)) {
    if (FORBIDDEN_METADATA_KEY.test(key)) {
      throw new Error(`Audit ${path}.${key} looks sensitive and must not be recorded`);
    }
    assertSafeMetadata(nested, `${path}.${key}`);
  }
}

/**
 * Appends an audit event. Pass the transaction that performs the audited change so the event
 * commits or rolls back with it.
 */
export async function recordAuditEvent(
  db: DbExecutor,
  input: AuditEventInput,
): Promise<{ id: string }> {
  const metadata = input.metadata ?? {};
  assertSafeMetadata(metadata);
  const [row] = await db
    .insert(auditEvents)
    .values({
      organizationId: input.organizationId,
      actorType: input.actor.type,
      actorUserId: input.actor.type === 'user' ? input.actor.userId : null,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      requestId: input.request?.requestId ?? null,
      ipAddress: input.request?.ipAddress ?? null,
      userAgent: input.request?.userAgent ?? null,
      metadata,
    })
    .returning({ id: auditEvents.id });
  await queueWebhookEvent(db, input);
  return row!;
}

/**
 * Audited actions that raise an outbound webhook event (VIS-032), keyed by action, valued by the
 * webhook event type. Mirrors WEBHOOK_EVENT_TYPES in @fsm/domain.
 */
export const WEBHOOK_AUDIT_ACTIONS: Readonly<Record<string, string>> = {
  'customer.created': 'customer.created',
  'request.created': 'request.created',
  'quote.sent': 'quote.sent',
  'quote.approved': 'quote.approved',
  'quote.changes_requested': 'quote.changes_requested',
  'quote.declined': 'quote.declined',
  'job.created': 'job.created',
  'job.completed': 'job.completed',
  'job.completed_with_override': 'job.completed',
  'visit.completed': 'visit.completed',
  'invoice.issued': 'invoice.issued',
  'invoice.voided': 'invoice.voided',
  'payment.recorded': 'payment.recorded',
  'payment.refunded': 'payment.refunded',
  'report.approved': 'report.approved',
  'report.signed': 'report.signed',
};

/** Outbox event type the worker fans out to subscribed webhook endpoints. */
export const WEBHOOK_OUTBOX_EVENT = 'webhook.event';

/**
 * Queues a webhook event in the audited transaction, so it is sent only if the change commits.
 * Skipped when no enabled endpoint of the organization subscribes to it. The payload is minimal
 * (PRD §9.4): what happened to which record; consumers read details through the API.
 */
async function queueWebhookEvent(db: DbExecutor, input: AuditEventInput): Promise<void> {
  const type = WEBHOOK_AUDIT_ACTIONS[input.action];
  if (!type || !input.entityId) return;
  const subscribed = await db.execute(
    sql`select 1 from webhook_endpoints where organization_id = ${input.organizationId} and enabled and ${type} = any(event_types) limit 1`,
  );
  if (subscribed.rows.length === 0) return;
  const number = input.metadata?.number;
  await enqueueOutboxEvent(db, {
    organizationId: input.organizationId,
    eventType: WEBHOOK_OUTBOX_EVENT,
    aggregateType: input.entityType,
    aggregateId: input.entityId,
    payload: {
      type,
      object: {
        type: input.entityType,
        id: input.entityId,
        ...(typeof number === 'string' ? { number } : {}),
      },
      actor: { type: input.actor.type },
    },
  });
}
