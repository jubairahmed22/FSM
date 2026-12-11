import type { TimelineEntry } from '@fsm/contracts';
import { auditEvents, users } from '@fsm/database';

/** Columns for an audit event shown on a timeline; join `users` on the actor. */
export const timelineEventColumns = {
  id: auditEvents.id,
  occurredAt: auditEvents.occurredAt,
  userId: auditEvents.actorUserId,
  name: users.name,
  action: auditEvents.action,
  entityType: auditEvents.entityType,
  entityId: auditEvents.entityId,
  metadata: auditEvents.metadata,
};

export interface TimelineEventRow {
  id: string;
  occurredAt: Date;
  userId: string | null;
  name: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: Record<string, unknown>;
}

export function eventEntry(e: TimelineEventRow): TimelineEntry {
  return {
    id: e.id,
    kind: 'event',
    occurredAt: e.occurredAt.toISOString(),
    actor: { userId: e.userId, name: e.name },
    body: e.action,
    entity: e.entityId ? { type: e.entityType, id: e.entityId } : null,
    metadata: e.metadata,
  };
}
