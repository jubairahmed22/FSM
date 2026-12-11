import { sql } from 'drizzle-orm';
import {
  check,
  index,
  inet,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { id, organizationId } from './columns.js';
import { users } from './identity.js';
import { organizations } from './tenancy.js';

/**
 * Append-only security and business audit trail (PRD 5.3, 8.1). The runtime roles have no
 * UPDATE/DELETE grant and a trigger rejects modification for every role (migration 0002).
 */
export const auditEvents = pgTable(
  'audit_events',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    actorType: text({ enum: ['user', 'system', 'customer'] }).notNull(),
    actorUserId: uuid().references(() => users.id),
    /** Dotted verb, e.g. organization.created, membership.role_changed. */
    action: text().notNull(),
    entityType: text().notNull(),
    entityId: uuid(),
    occurredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    requestId: text(),
    ipAddress: inet(),
    userAgent: text(),
    metadata: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [
    index('audit_events_org_occurred_idx').on(t.organizationId, t.occurredAt.desc()),
    index('audit_events_org_entity_idx').on(t.organizationId, t.entityType, t.entityId),
    // CRM-003: everything recorded about one customer, for their timeline.
    index('audit_events_org_customer_idx').on(
      t.organizationId,
      sql`(${t.metadata} ->> 'customerId')`,
    ),
    check('audit_events_actor_type_check', sql`${t.actorType} in ('user', 'system', 'customer')`),
    check(
      'audit_events_actor_user_check',
      sql`(${t.actorType} = 'user') = (${t.actorUserId} is not null)`,
    ),
  ],
);

/**
 * Transactional outbox (PRD 10.4). Rows are written in the same transaction as the state change
 * and relayed to the queue by the worker; consumers de-duplicate on `id` (= event_id).
 */
export const outboxEvents = pgTable(
  'outbox_events',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    eventType: text().notNull(),
    schemaVersion: integer().notNull().default(1),
    aggregateType: text().notNull(),
    aggregateId: uuid().notNull(),
    payload: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    occurredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** Earliest time the relay may (re)try this row; used for backoff. */
    availableAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    publishedAt: timestamp({ withTimezone: true }),
    attempts: integer().notNull().default(0),
    lastError: text(),
  },
  (t) => [
    index('outbox_events_pending_idx')
      .on(t.availableAt)
      .where(sql`${t.publishedAt} is null`),
  ],
);

/**
 * Idempotency keys for retried create/issue/pay/convert operations (PRD 9.1). Scoped per
 * organization; the same key with a different request hash is rejected.
 */
export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    organizationId: organizationId().references(() => organizations.id),
    key: text().notNull(),
    userId: uuid().references(() => users.id),
    /** METHOD + route template, e.g. "POST /quotes/:id/send". */
    operation: text().notNull(),
    requestHash: text().notNull(),
    state: text({ enum: ['in_progress', 'completed'] })
      .notNull()
      .default('in_progress'),
    responseStatus: integer(),
    responseBody: jsonb(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.key] }),
    index('idempotency_keys_expires_idx').on(t.expiresAt),
    check('idempotency_keys_key_check', sql`length(${t.key}) between 8 and 255`),
    check('idempotency_keys_state_check', sql`${t.state} in ('in_progress', 'completed')`),
  ],
);
