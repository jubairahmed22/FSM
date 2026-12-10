import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { id, organizationId, timestamps } from './columns.js';
import { users } from './identity.js';
import { jobVisits } from './jobs.js';
import { memberships, organizations } from './tenancy.js';

export const FIELD_OPERATION_KINDS = [
  'visit_action',
  'visit_note',
  'visit_checklist',
  'visit_signature',
] as const;

/**
 * Operations sent by field devices (TEC-006, C-2). The client generates the id before the
 * request is queued; a repeat of the same id returns the first outcome instead of acting
 * twice, so a flaky connection or a replayed offline queue never duplicates work. Rows are
 * append-only.
 */
export const fieldOperations = pgTable(
  'field_operations',
  {
    organizationId: organizationId().references(() => organizations.id),
    operationId: uuid().notNull(),
    userId: uuid().notNull(),
    kind: text({ enum: FIELD_OPERATION_KINDS }).notNull(),
    visitId: uuid().notNull(),
    /** What the operation did, e.g. `{ action, from, to }` or `{ commentId }`. */
    result: jsonb().$type<Record<string, unknown>>().notNull(),
    /** The device's time for the operation; the server's is `created_at`. */
    occurredAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.operationId] }),
    foreignKey({
      name: 'field_operations_visit_fk',
      columns: [t.organizationId, t.visitId],
      foreignColumns: [jobVisits.organizationId, jobVisits.id],
    }),
    foreignKey({
      name: 'field_operations_member_fk',
      columns: [t.organizationId, t.userId],
      foreignColumns: [memberships.organizationId, memberships.userId],
    }),
    index('field_operations_visit_idx').on(t.organizationId, t.visitId),
    check(
      'field_operations_kind_check',
      sql`${t.kind} in ('visit_action', 'visit_note', 'visit_checklist', 'visit_signature')`,
    ),
  ],
);

export const TIME_ENTRY_KINDS = ['travel', 'on_site'] as const;
export const TIME_ENTRY_SOURCES = ['field', 'office'] as const;

/**
 * Time entries (TEC-004). Field actions open and close them with the device's times; a
 * person has at most one open entry. Office corrections need `job.update`, keep the entry's
 * identity and are audited with the before and after times.
 */
export const timeEntries = pgTable(
  'time_entries',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    visitId: uuid().notNull(),
    userId: uuid().notNull(),
    kind: text({ enum: TIME_ENTRY_KINDS }).notNull(),
    startedAt: timestamp({ withTimezone: true }).notNull(),
    endedAt: timestamp({ withTimezone: true }),
    source: text({ enum: TIME_ENTRY_SOURCES }).notNull().default('field'),
    /** Set when someone corrected the times after the fact. */
    editedAt: timestamp({ withTimezone: true }),
    editedByUserId: uuid().references(() => users.id),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('time_entries_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'time_entries_visit_fk',
      columns: [t.organizationId, t.visitId],
      foreignColumns: [jobVisits.organizationId, jobVisits.id],
    }),
    foreignKey({
      name: 'time_entries_member_fk',
      columns: [t.organizationId, t.userId],
      foreignColumns: [memberships.organizationId, memberships.userId],
    }),
    uniqueIndex('time_entries_one_open_unique')
      .on(t.organizationId, t.userId)
      .where(sql`${t.endedAt} is null`),
    index('time_entries_visit_idx').on(t.organizationId, t.visitId),
    check('time_entries_kind_check', sql`${t.kind} in ('travel', 'on_site')`),
    check('time_entries_source_check', sql`${t.source} in ('field', 'office')`),
    check('time_entries_order_check', sql`${t.endedAt} is null or ${t.endedAt} >= ${t.startedAt}`),
    check('time_entries_edit_check', sql`(${t.editedAt} is null) = (${t.editedByUserId} is null)`),
  ],
);

export type TimeEntry = typeof timeEntries.$inferSelect;
