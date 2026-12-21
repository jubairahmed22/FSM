import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { citext, id, organizationId, timestamps } from './columns.js';
import { customers } from './crm.js';
import { memberships, organizations } from './tenancy.js';

// Mirrors @fsm/domain notifications.ts (this package does not depend on the domain package).
export const NOTIFICATION_TEMPLATES = [
  'invitation',
  'quote',
  'invoice',
  'share',
  'visit_staff',
  'visit_customer',
  'quote_response',
  'request_acknowledgement',
  'portal_sign_in',
  'collaborator_invitation',
  'review_request',
  'refund_update',
  'payment_receipt',
  'payment_received',
  'new_request',
  'quote_approval',
  'collaborator_comment',
  'collaborator_reply',
  'test',
] as const;
export const NOTIFICATION_CATEGORIES = [
  'schedule',
  'quote_responses',
  'payments',
  'new_requests',
  'quote_approvals',
  'collaborator_comments',
] as const;
export const NOTIFICATION_STATUSES = ['queued', 'sent', 'failed', 'suppressed'] as const;
export const NOTIFICATION_SUPPRESS_REASONS = [
  'opted_out',
  'no_address',
  'disabled_by_organization',
] as const;

/**
 * Delivery log (NOT-001): one row per message. The content (which can hold a link token) lives
 * only in the outbox event; this row records who it was for, why, and what happened.
 */
export const notificationMessages = pgTable(
  'notification_messages',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    template: text({ enum: NOTIFICATION_TEMPLATES }).notNull(),
    channel: text({ enum: ['email'] })
      .notNull()
      .default('email'),
    category: text({ enum: NOTIFICATION_CATEGORIES }),
    recipientUserId: uuid(),
    recipientCustomerId: uuid(),
    recipientEmail: citext(),
    status: text({ enum: NOTIFICATION_STATUSES }).notNull(),
    suppressReason: text({ enum: NOTIFICATION_SUPPRESS_REASONS }),
    attempts: integer().notNull().default(0),
    lastError: text(),
    sentAt: timestamp({ withTimezone: true }),
    /** What the message is about, for the delivery log. */
    entityType: text(),
    entityId: uuid(),
    /**
     * In-app alert for a team member: a short line with no secrets, and a path inside the app
     * (never a link token). Kept whatever happened to the email, so turning an email off does not
     * hide the alert.
     */
    headline: text(),
    linkPath: text(),
    /** When the member saw it in the app. */
    readAt: timestamp({ withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    index('notification_messages_recipient_user_idx').on(
      t.organizationId,
      t.recipientUserId,
      t.createdAt,
    ),
    index('notification_messages_org_created_idx').on(t.organizationId, t.createdAt),
    index('notification_messages_entity_idx').on(t.organizationId, t.entityType, t.entityId),
    // CRM-003: a customer's communication history on their timeline.
    index('notification_messages_customer_idx').on(
      t.organizationId,
      t.recipientCustomerId,
      t.createdAt,
    ),
    foreignKey({
      name: 'notification_messages_customer_fk',
      columns: [t.organizationId, t.recipientCustomerId],
      foreignColumns: [customers.organizationId, customers.id],
    }),
    check(
      'notification_messages_suppressed_check',
      sql`(${t.status} = 'suppressed') = (${t.suppressReason} is not null)`,
    ),
    check(
      'notification_messages_address_check',
      sql`${t.status} = 'suppressed' or ${t.recipientEmail} is not null`,
    ),
    check(
      'notification_messages_link_path_check',
      sql`${t.linkPath} is null or (${t.linkPath} like '/%' and ${t.linkPath} not like '//%')`,
    ),
    check(
      'notification_messages_sent_check',
      sql`(${t.status} = 'sent') = (${t.sentAt} is not null)`,
    ),
  ],
);

/** NOT-002: a member's opt-outs; a missing row means the notification is on. */
export const notificationPreferences = pgTable(
  'notification_preferences',
  {
    organizationId: organizationId().references(() => organizations.id),
    userId: uuid().notNull(),
    category: text({ enum: NOTIFICATION_CATEGORIES }).notNull(),
    email: boolean().notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.userId, t.category] }),
    foreignKey({
      name: 'notification_preferences_member_fk',
      columns: [t.organizationId, t.userId],
      foreignColumns: [memberships.organizationId, memberships.userId],
    }),
  ],
);
