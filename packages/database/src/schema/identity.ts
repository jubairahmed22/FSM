import { sql } from 'drizzle-orm';
import { check, pgTable, text } from 'drizzle-orm/pg-core';
import { citext, id, timestamps } from './columns.js';

/** Global identity. Organization access is granted only through `memberships` (PRD 8.1). */
export const users = pgTable(
  'users',
  {
    id: id(),
    email: citext().notNull().unique(),
    name: text().notNull(),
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
