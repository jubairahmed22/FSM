import { sql } from 'drizzle-orm';
import { boolean, check, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { citext, id, timestamps } from './columns.js';

/** Global identity. Organization access is granted only through `memberships` (PRD 8.1). */
export const users = pgTable(
  'users',
  {
    id: id(),
    email: citext().notNull().unique(),
    emailVerified: boolean().notNull().default(false),
    name: text().notNull(),
    image: text(),
    status: text({ enum: ['active', 'disabled'] })
      .notNull()
      .default('active'),
    ...timestamps(),
  },
  (t) => [
    check('users_status_check', sql`${t.status} in ('active', 'disabled')`),
    check('users_email_check', sql`position('@' in ${t.email}) > 1`),
  ],
);

/*
 * Authentication tables used by Better Auth (ADR-0003). Global, not tenant-scoped; only the API
 * identity module reads them. Passwords live in accounts.password as a scrypt hash.
 */
export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: text().notNull().unique(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    ipAddress: text(),
    userAgent: text(),
    ...timestamps(),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const accounts = pgTable(
  'accounts',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Provider's subject id; equals the user id for the credential provider. */
    accountId: text().notNull(),
    providerId: text().notNull(),
    accessToken: text(),
    refreshToken: text(),
    idToken: text(),
    accessTokenExpiresAt: timestamp({ withTimezone: true }),
    refreshTokenExpiresAt: timestamp({ withTimezone: true }),
    scope: text(),
    password: text(),
    ...timestamps(),
  },
  (t) => [index('accounts_user_idx').on(t.userId)],
);

export const verifications = pgTable(
  'verifications',
  {
    id: id(),
    identifier: text().notNull(),
    value: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    ...timestamps(),
  },
  (t) => [index('verifications_identifier_idx').on(t.identifier)],
);
