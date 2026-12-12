import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { id, organizationId, timestamps } from './columns.js';
import { users } from './identity.js';
import { organizations } from './tenancy.js';

/** Mirrors @fsm/domain webhooks.ts (this package does not depend on the domain package). */
export const WEBHOOK_DELIVERY_STATUSES = ['pending', 'succeeded', 'failed'] as const;

/**
 * Outbound webhook endpoints (VIS-032, PRD §9.4). The signing secret is stored sealed with the
 * data encryption key; only its last characters are kept readable, as a hint. After a rotation
 * the previous secret keeps signing until `previous_secret_expires_at`.
 */
export const webhookEndpoints = pgTable(
  'webhook_endpoints',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    url: text().notNull(),
    description: text().notNull().default(''),
    eventTypes: text().array().notNull(),
    enabled: boolean().notNull().default(true),
    secretSealed: text().notNull(),
    secretHint: text().notNull(),
    previousSecretSealed: text(),
    previousSecretExpiresAt: timestamp({ withTimezone: true }),
    secretRotatedAt: timestamp({ withTimezone: true }),
    createdByUserId: uuid().references(() => users.id),
    ...timestamps(),
  },
  (t) => [
    unique('webhook_endpoints_org_id_unique').on(t.organizationId, t.id),
    index('webhook_endpoints_enabled_idx')
      .on(t.organizationId)
      .where(sql`${t.enabled}`),
    check('webhook_endpoints_events_check', sql`cardinality(${t.eventTypes}) > 0`),
  ],
);

/**
 * One event for one endpoint. `(endpoint_id, event_id)` is unique, so fanning an event out twice
 * never sends it twice; a replay re-sends the same row with the same event id.
 */
export const webhookDeliveries = pgTable(
  'webhook_deliveries',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    endpointId: uuid().notNull(),
    eventId: uuid().notNull(),
    eventType: text().notNull(),
    /** The exact JSON envelope that is signed and sent. */
    body: jsonb().$type<Record<string, unknown>>().notNull(),
    status: text({ enum: WEBHOOK_DELIVERY_STATUSES }).notNull().default('pending'),
    attempts: integer().notNull().default(0),
    maxAttempts: integer().notNull(),
    /** When the dispatcher may next pick the row up (also its claim lease); null once settled. */
    nextAttemptAt: timestamp({ withTimezone: true }),
    lastAttemptAt: timestamp({ withTimezone: true }),
    lastStatusCode: integer(),
    lastError: text(),
    deliveredAt: timestamp({ withTimezone: true }),
    replayCount: integer().notNull().default(0),
    ...timestamps(),
  },
  (t) => [
    unique('webhook_deliveries_org_id_unique').on(t.organizationId, t.id),
    unique('webhook_deliveries_event_unique').on(t.endpointId, t.eventId),
    foreignKey({
      name: 'webhook_deliveries_endpoint_fk',
      columns: [t.organizationId, t.endpointId],
      foreignColumns: [webhookEndpoints.organizationId, webhookEndpoints.id],
    }),
    index('webhook_deliveries_due_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.status} = 'pending'`),
    index('webhook_deliveries_org_created_idx').on(t.organizationId, t.createdAt),
    check(
      'webhook_deliveries_status_check',
      sql`${t.status} in ('pending', 'succeeded', 'failed')`,
    ),
  ],
);

/** Every HTTP attempt, kept as evidence of what the endpoint answered. Immutable. */
export const webhookDeliveryAttempts = pgTable(
  'webhook_delivery_attempts',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    deliveryId: uuid().notNull(),
    attempt: integer().notNull(),
    attemptedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    durationMs: integer().notNull(),
    statusCode: integer(),
    error: text(),
    /** First kilobyte of the response body, for diagnosis. */
    responseExcerpt: text(),
  },
  (t) => [
    foreignKey({
      name: 'webhook_delivery_attempts_delivery_fk',
      columns: [t.organizationId, t.deliveryId],
      foreignColumns: [webhookDeliveries.organizationId, webhookDeliveries.id],
    }),
    index('webhook_delivery_attempts_delivery_idx').on(t.deliveryId, t.attempt),
  ],
);
