import type { DbExecutor } from './client.js';
import { auditEvents } from './schema/index.js';

export type AuditActor =
  | { type: 'user'; userId: string }
  | { type: 'system' }
  | { type: 'customer' };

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
  return row!;
}
