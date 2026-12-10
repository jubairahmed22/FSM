import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { id, organizationId, timestamps } from './columns.js';
import { users } from './identity.js';
import { memberships, organizations } from './tenancy.js';

export const AVAILABILITY_KINDS = ['time_off', 'block'] as const;

/**
 * Time off and manual schedule blocks (SCH-005, TEAM-002). A block makes a person unavailable
 * for [start_at, end_at); scheduling over it needs a permitted, audited override. Entries are
 * cancelled, never deleted, so the schedule's history stays explainable. Time off is recorded
 * as approved by whoever enters it; a request-and-approve flow is P1.
 */
export const availabilityBlocks = pgTable(
  'availability_blocks',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    userId: uuid().notNull(),
    kind: text({ enum: AVAILABILITY_KINDS }).notNull(),
    title: text().notNull(),
    startAt: timestamp({ withTimezone: true }).notNull(),
    endAt: timestamp({ withTimezone: true }).notNull(),
    /** The IANA zone the entry was made in, for display. */
    timezone: text().notNull(),
    createdByUserId: uuid().references(() => users.id),
    cancelledAt: timestamp({ withTimezone: true }),
    cancelledByUserId: uuid().references(() => users.id),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('availability_blocks_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'availability_blocks_member_fk',
      columns: [t.organizationId, t.userId],
      foreignColumns: [memberships.organizationId, memberships.userId],
    }),
    index('availability_blocks_org_user_start_idx').on(t.organizationId, t.userId, t.startAt),
    index('availability_blocks_org_start_idx').on(t.organizationId, t.startAt),
    check('availability_blocks_kind_check', sql`${t.kind} in ('time_off', 'block')`),
    check('availability_blocks_order_check', sql`${t.endAt} > ${t.startAt}`),
    check(
      'availability_blocks_length_check',
      sql`${t.endAt} - ${t.startAt} <= interval '366 days'`,
    ),
    check('availability_blocks_title_check', sql`char_length(${t.title}) between 1 and 120`),
    check(
      'availability_blocks_cancel_check',
      sql`(${t.cancelledAt} is null) = (${t.cancelledByUserId} is null)`,
    ),
  ],
);

export type AvailabilityBlock = typeof availabilityBlocks.$inferSelect;
