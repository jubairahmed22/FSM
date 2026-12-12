import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { citext, id, organizationId } from './columns.js';
import { customers } from './crm.js';

/**
 * CUS-005: single-use sign-in links for the customer portal, sent to an email address on the
 * customer's record (the customer or one of its contacts). Only the SHA-256 of the token is
 * kept; a link expires after 20 minutes and works once.
 */
export const portalSignInTokens = pgTable(
  'portal_sign_in_tokens',
  {
    id: id(),
    organizationId: organizationId(),
    customerId: uuid().notNull(),
    email: citext().notNull(),
    tokenHash: text().notNull().unique('portal_sign_in_tokens_token_hash_unique'),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    usedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'portal_sign_in_tokens_customer_fk',
      columns: [t.organizationId, t.customerId],
      foreignColumns: [customers.organizationId, customers.id],
    }).onDelete('cascade'),
    index('portal_sign_in_tokens_customer_idx').on(t.organizationId, t.customerId),
    check('portal_sign_in_tokens_token_hash_check', sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
  ],
);

/**
 * CUS-005: a signed-in customer portal session, for one customer of one organization. Lasts
 * seven days at most; signing out revokes it. Each use re-checks that the address still
 * belongs to the customer, so removing it from the record ends access.
 */
export const portalSessions = pgTable(
  'portal_sessions',
  {
    id: id(),
    organizationId: organizationId(),
    customerId: uuid().notNull(),
    email: citext().notNull(),
    tokenHash: text().notNull().unique('portal_sessions_token_hash_unique'),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    lastSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('portal_sessions_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'portal_sessions_customer_fk',
      columns: [t.organizationId, t.customerId],
      foreignColumns: [customers.organizationId, customers.id],
    }).onDelete('cascade'),
    index('portal_sessions_customer_idx').on(t.organizationId, t.customerId),
    check('portal_sessions_token_hash_check', sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
  ],
);
