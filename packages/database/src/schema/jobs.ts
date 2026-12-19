import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { id, organizationId, timestamps } from './columns.js';
import { users } from './identity.js';
import { CATALOG_ITEM_TYPES, catalogItems, TAX_TREATMENTS } from './catalog.js';
import { customers, serviceLocations } from './crm.js';
import { requests } from './requests.js';
import { quotes } from './quotes.js';
import { branches, memberships, organizations } from './tenancy.js';

export const JOB_STATUSES = [
  'draft',
  'ready',
  'scheduled',
  'in_progress',
  'on_hold',
  'completed',
  'cancelled',
] as const;
export const JOB_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export const VISIT_STATUSES = [
  'unscheduled',
  'scheduled',
  'dispatched',
  'en_route',
  'on_site',
  'in_progress',
  'completed',
  'cancelled',
  'missed',
] as const;
export const ASSIGNMENT_STATUSES = [
  'assigned',
  'accepted',
  'started',
  'completed',
  'removed',
] as const;

/**
 * CFG-002: an organization's own names for stages of its work, each under one fixed job status.
 * Rules (scheduling, field work, billing) only ever read the job status; a custom status is a
 * label within it. Its base status never changes, and it is archived rather than deleted, so a
 * job keeps the meaning it had.
 */
export const jobCustomStatuses = pgTable(
  'job_custom_statuses',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    baseStatus: text({ enum: JOB_STATUSES }).notNull(),
    name: text().notNull(),
    position: integer().notNull().default(0),
    archivedAt: timestamp({ withTimezone: true }),
    createdByUserId: uuid().references(() => users.id),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('job_custom_statuses_org_id_unique').on(t.organizationId, t.id),
    unique('job_custom_statuses_org_id_status_unique').on(t.organizationId, t.id, t.baseStatus),
    uniqueIndex('job_custom_statuses_name_unique')
      .on(t.organizationId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
    check(
      'job_custom_statuses_base_check',
      sql`${t.baseStatus} in ('draft', 'ready', 'scheduled', 'in_progress', 'on_hold', 'completed', 'cancelled')`,
    ),
    check('job_custom_statuses_name_check', sql`length(${t.name}) between 1 and 40`),
  ],
);

export type JobCustomStatus = typeof jobCustomStatuses.$inferSelect;

/**
 * Jobs (JOB-001/002, PRD 7.3). The operational record of work for a customer at one service
 * location. A job is created directly, from a request or from an approved quote; source links
 * are optional and explicit. A quote converts to at most one job (QUO-005), enforced by a
 * unique index. Lines are snapshots, so later catalog or quote changes never alter a job.
 */
export const jobs = pgTable(
  'jobs',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    branchId: uuid().notNull(),
    number: text().notNull(),
    customerId: uuid().notNull(),
    serviceLocationId: uuid().notNull(),
    requestId: uuid(),
    quoteId: uuid(),
    /** The approved quote revision the job was built from. */
    quoteRevision: integer(),
    title: text().notNull(),
    /** Scope of work; customer-facing. */
    description: text().notNull().default(''),
    priority: text({ enum: JOB_PRIORITIES }).notNull().default('normal'),
    status: text({ enum: JOB_STATUSES }).notNull().default('draft'),
    statusChangedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    statusReason: text(),
    /** CFG-002: the organization's own stage within `status`; cleared when the status moves. */
    customStatusId: uuid(),
    expectedDurationMinutes: integer(),
    /** Hidden from customer-facing views unless shareable (JOB-002). */
    instructions: text().notNull().default(''),
    instructionsShareable: boolean().notNull().default(false),
    /** Completion needs a customer signature on the job (JOB-005, TEC-005). */
    signatureRequired: boolean().notNull().default(false),
    /** Skills the work needs; technician suggestions match them (SCH-007). */
    requiredSkills: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    currency: text().notNull(),
    taxRate: numeric({ precision: 7, scale: 4 }).notNull().default('0'),
    terms: text().notNull().default(''),
    subtotalMinor: bigint({ mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    discountMinor: bigint({ mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    taxMinor: bigint({ mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    totalMinor: bigint({ mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    /** CRM-006 (ADR-0004): custom field values keyed by definition id. */
    customFields: jsonb()
      .$type<Record<string, string | boolean>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdByUserId: uuid().references(() => users.id),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    check('jobs_custom_fields_check', sql`jsonb_typeof(${t.customFields}) = 'object'`),
    check('jobs_required_skills_check', sql`cardinality(${t.requiredSkills}) <= 10`),
    unique('jobs_org_id_unique').on(t.organizationId, t.id),
    unique('jobs_org_number_unique').on(t.organizationId, t.number),
    uniqueIndex('jobs_org_quote_unique')
      .on(t.organizationId, t.quoteId)
      .where(sql`${t.quoteId} is not null`),
    foreignKey({
      name: 'jobs_branch_fk',
      columns: [t.organizationId, t.branchId],
      foreignColumns: [branches.organizationId, branches.id],
    }),
    foreignKey({
      name: 'jobs_customer_fk',
      columns: [t.organizationId, t.customerId],
      foreignColumns: [customers.organizationId, customers.id],
    }),
    foreignKey({
      name: 'jobs_location_fk',
      columns: [t.organizationId, t.serviceLocationId],
      foreignColumns: [serviceLocations.organizationId, serviceLocations.id],
    }),
    foreignKey({
      name: 'jobs_request_fk',
      columns: [t.organizationId, t.requestId],
      foreignColumns: [requests.organizationId, requests.id],
    }),
    foreignKey({
      name: 'jobs_quote_fk',
      columns: [t.organizationId, t.quoteId],
      foreignColumns: [quotes.organizationId, quotes.id],
    }),
    foreignKey({
      name: 'jobs_custom_status_fk',
      columns: [t.organizationId, t.customStatusId, t.status],
      foreignColumns: [
        jobCustomStatuses.organizationId,
        jobCustomStatuses.id,
        jobCustomStatuses.baseStatus,
      ],
    }),
    index('jobs_org_custom_status_idx')
      .on(t.organizationId, t.customStatusId)
      .where(sql`${t.customStatusId} is not null`),
    index('jobs_org_status_idx').on(t.organizationId, t.status, t.id),
    index('jobs_org_customer_idx').on(t.organizationId, t.customerId),
    index('jobs_org_request_idx').on(t.organizationId, t.requestId),
    check(
      'jobs_status_check',
      sql`${t.status} in ('draft', 'ready', 'scheduled', 'in_progress', 'on_hold', 'completed', 'cancelled')`,
    ),
    check('jobs_priority_check', sql`${t.priority} in ('low', 'normal', 'high', 'urgent')`),
    check('jobs_title_check', sql`length(${t.title}) between 1 and 200`),
    check('jobs_currency_check', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check('jobs_tax_rate_check', sql`${t.taxRate} between 0 and 100`),
    check(
      'jobs_duration_check',
      sql`${t.expectedDurationMinutes} is null or ${t.expectedDurationMinutes} between 1 and 525600`,
    ),
    check('jobs_quote_revision_check', sql`(${t.quoteId} is null) = (${t.quoteRevision} is null)`),
    check(
      'jobs_reason_check',
      sql`${t.status} not in ('on_hold', 'cancelled') or ${t.statusReason} is not null`,
    ),
    check(
      'jobs_totals_check',
      sql`${t.subtotalMinor} >= 0 and ${t.discountMinor} >= 0 and ${t.taxMinor} >= 0 and ${t.totalMinor} = ${t.subtotalMinor} - ${t.discountMinor} + ${t.taxMinor}`,
    ),
  ],
);

/** Priced lines of a job: copied from the approved quote revision or entered directly. */
export const jobLineItems = pgTable(
  'job_line_items',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    jobId: uuid().notNull(),
    position: integer().notNull(),
    catalogItemId: uuid(),
    itemType: text({ enum: CATALOG_ITEM_TYPES }).notNull(),
    name: text().notNull(),
    description: text().notNull().default(''),
    unit: text().notNull().default('each'),
    quantity: numeric({ precision: 18, scale: 6 }).notNull(),
    unitPrice: numeric({ precision: 18, scale: 6 }).notNull(),
    /** Internal only (CAT-003). */
    unitCost: numeric({ precision: 18, scale: 6 }),
    taxTreatment: text({ enum: TAX_TREATMENTS }).notNull(),
    /** Signed: discounts are negative. */
    lineTotalMinor: bigint({ mode: 'bigint' }).notNull(),
    ...timestamps(),
  },
  (t) => [
    unique('job_line_items_position_unique').on(t.organizationId, t.jobId, t.position),
    foreignKey({
      name: 'job_line_items_job_fk',
      columns: [t.organizationId, t.jobId],
      foreignColumns: [jobs.organizationId, jobs.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'job_line_items_catalog_fk',
      columns: [t.organizationId, t.catalogItemId],
      foreignColumns: [catalogItems.organizationId, catalogItems.id],
    }),
    check(
      'job_line_items_type_check',
      sql`${t.itemType} in ('service', 'material', 'fee', 'discount')`,
    ),
    check('job_line_items_tax_check', sql`${t.taxTreatment} in ('taxable', 'exempt')`),
    check('job_line_items_name_check', sql`length(${t.name}) between 1 and 200`),
    check('job_line_items_quantity_check', sql`${t.quantity} > 0`),
    check('job_line_items_price_check', sql`${t.unitPrice} >= 0`),
    check('job_line_items_position_check', sql`${t.position} >= 0`),
  ],
);

/**
 * Visits (JOB-003, PRD 7.3/8.2). One job has one or more visits, each with its own window and
 * execution status. Times are UTC instants with the IANA time zone they were booked in.
 */
/**
 * A recurring visit pattern on a job (SCH-008). The rule repeats a local wall-clock time in
 * `timezone`; its visits are rows in job_visits keyed by (series, occurrence date), so
 * generating twice is a no-op. Changing the pattern means ending the series and starting a
 * new one; start time, duration and instructions can change for the visits still to come.
 */
export const visitSeries = pgTable(
  'visit_series',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    jobId: uuid().notNull(),
    frequency: text({ enum: ['daily', 'weekly', 'monthly'] }).notNull(),
    interval: integer().notNull(),
    /** ISO weekdays for weekly rules; empty means the start date's weekday. */
    weekdays: integer()
      .array()
      .notNull()
      .default(sql`'{}'::integer[]`),
    startDate: date({ mode: 'string' }).notNull(),
    startTime: text().notNull(),
    durationMinutes: integer().notNull(),
    timezone: text().notNull(),
    endCount: integer(),
    endUntil: date({ mode: 'string' }),
    instructions: text().notNull().default(''),
    /** Ended series generate nothing more; their past visits stay. */
    endedAt: timestamp({ withTimezone: true }),
    createdByUserId: uuid().references(() => users.id),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('visit_series_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'visit_series_job_fk',
      columns: [t.organizationId, t.jobId],
      foreignColumns: [jobs.organizationId, jobs.id],
    }),
    index('visit_series_org_job_idx').on(t.organizationId, t.jobId),
    check('visit_series_frequency_check', sql`${t.frequency} in ('daily', 'weekly', 'monthly')`),
    check('visit_series_interval_check', sql`${t.interval} between 1 and 52`),
    check('visit_series_time_check', sql`${t.startTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
    check('visit_series_duration_check', sql`${t.durationMinutes} between 5 and 1440`),
    check('visit_series_end_check', sql`(${t.endCount} is null) <> (${t.endUntil} is null)`),
    check(
      'visit_series_count_check',
      sql`${t.endCount} is null or ${t.endCount} between 1 and 200`,
    ),
  ],
);

export const jobVisits = pgTable(
  'job_visits',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    jobId: uuid().notNull(),
    status: text({ enum: VISIT_STATUSES }).notNull().default('unscheduled'),
    statusChangedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    startAt: timestamp({ withTimezone: true }),
    endAt: timestamp({ withTimezone: true }),
    timezone: text().notNull(),
    /**
     * PRD 15.3: the start time the customer was last reminded about, the day before. A visit moved
     * to a new time differs from it, so it gets a fresh reminder.
     */
    reminderSentFor: timestamp({ withTimezone: true }),
    /** Visit-specific note for the technicians; internal. */
    instructions: text().notNull().default(''),
    cancelReason: text(),
    /** Set when the visit was generated by a recurring series (SCH-008). */
    seriesId: uuid(),
    /** The series occurrence this visit stands for, as a local date. */
    occurrenceDate: date({ mode: 'string' }),
    /** Edited on its own: series-wide changes no longer touch it. */
    detached: boolean().notNull().default(false),
    createdByUserId: uuid().references(() => users.id),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('job_visits_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'job_visits_series_fk',
      columns: [t.organizationId, t.seriesId],
      foreignColumns: [visitSeries.organizationId, visitSeries.id],
    }),
    uniqueIndex('job_visits_series_occurrence_unique')
      .on(t.organizationId, t.seriesId, t.occurrenceDate)
      .where(sql`${t.seriesId} is not null`),
    check('job_visits_series_check', sql`(${t.seriesId} is null) = (${t.occurrenceDate} is null)`),
    foreignKey({
      name: 'job_visits_job_fk',
      columns: [t.organizationId, t.jobId],
      foreignColumns: [jobs.organizationId, jobs.id],
    }),
    index('job_visits_org_job_idx').on(t.organizationId, t.jobId),
    index('job_visits_org_start_idx').on(t.organizationId, t.startAt),
    check(
      'job_visits_status_check',
      sql`${t.status} in ('unscheduled', 'scheduled', 'dispatched', 'en_route', 'on_site', 'in_progress', 'completed', 'cancelled', 'missed')`,
    ),
    check('job_visits_window_check', sql`(${t.startAt} is null) = (${t.endAt} is null)`),
    check('job_visits_order_check', sql`${t.endAt} > ${t.startAt}`),
    check(
      'job_visits_unscheduled_check',
      sql`${t.status} <> 'unscheduled' or ${t.startAt} is null`,
    ),
    check(
      'job_visits_scheduled_check',
      sql`${t.status} not in ('scheduled', 'dispatched', 'en_route', 'on_site', 'in_progress') or ${t.startAt} is not null`,
    ),
    check(
      'job_visits_cancel_reason_check',
      sql`(${t.status} = 'cancelled') = (${t.cancelReason} is not null)`,
    ),
  ],
);

/**
 * Technician assignments (JOB-003). A visit has any number of technicians; assignment status
 * is separate from visit status. Removed assignments are kept for history, and only one
 * active assignment per person and visit exists.
 */
export const visitAssignments = pgTable(
  'visit_assignments',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    visitId: uuid().notNull(),
    userId: uuid().notNull(),
    status: text({ enum: ASSIGNMENT_STATUSES }).notNull().default('assigned'),
    assignedByUserId: uuid().references(() => users.id),
    removedAt: timestamp({ withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    foreignKey({
      name: 'visit_assignments_visit_fk',
      columns: [t.organizationId, t.visitId],
      foreignColumns: [jobVisits.organizationId, jobVisits.id],
    }),
    foreignKey({
      name: 'visit_assignments_member_fk',
      columns: [t.organizationId, t.userId],
      foreignColumns: [memberships.organizationId, memberships.userId],
    }),
    uniqueIndex('visit_assignments_active_unique')
      .on(t.organizationId, t.visitId, t.userId)
      .where(sql`${t.status} <> 'removed'`),
    index('visit_assignments_org_user_idx').on(t.organizationId, t.userId),
    check(
      'visit_assignments_status_check',
      sql`${t.status} in ('assigned', 'accepted', 'started', 'completed', 'removed')`,
    ),
    check(
      'visit_assignments_removed_check',
      sql`(${t.status} = 'removed') = (${t.removedAt} is not null)`,
    ),
  ],
);

export const CHANGE_ORDER_STATUSES = ['pending', 'approved', 'declined', 'cancelled'] as const;
export const CHANGE_ORDER_APPROVALS = ['customer', 'emergency_override'] as const;

/**
 * JOB-007: additional work on a job, described separately and approved before it changes the
 * billable scope. Approval appends its lines to the job; the record keeps what was approved.
 */
export const jobChangeOrders = pgTable(
  'job_change_orders',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    jobId: uuid().notNull(),
    /** 1, 2, 3… within the job. */
    number: integer().notNull(),
    title: text().notNull(),
    description: text().notNull().default(''),
    /** The priced lines as proposed; frozen. Each with its signed total in minor units. */
    lines: jsonb().$type<ChangeOrderLineSnapshot[]>().notNull(),
    subtotalMinor: bigint({ mode: 'bigint' }).notNull(),
    discountMinor: bigint({ mode: 'bigint' }).notNull(),
    taxMinor: bigint({ mode: 'bigint' }).notNull(),
    totalMinor: bigint({ mode: 'bigint' }).notNull(),
    status: text({ enum: CHANGE_ORDER_STATUSES }).notNull().default('pending'),
    approval: text({ enum: CHANGE_ORDER_APPROVALS }),
    /** Customer approval: who approved and how (e.g. "On site, signed the work sheet"). */
    approverName: text(),
    /** Emergency override reason, decline reason or approval note. */
    decisionNote: text().notNull().default(''),
    decidedAt: timestamp({ withTimezone: true }),
    decidedByUserId: uuid().references(() => users.id),
    createdByUserId: uuid().references(() => users.id),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('job_change_orders_number_unique').on(t.organizationId, t.jobId, t.number),
    foreignKey({
      name: 'job_change_orders_job_fk',
      columns: [t.organizationId, t.jobId],
      foreignColumns: [jobs.organizationId, jobs.id],
    }),
    check(
      'job_change_orders_status_check',
      sql`${t.status} in ('pending', 'approved', 'declined', 'cancelled')`,
    ),
    check(
      'job_change_orders_approval_check',
      sql`(${t.status} = 'approved') = (${t.approval} is not null)
        and (${t.approval} is distinct from 'customer' or length(coalesce(${t.approverName}, '')) > 0)
        and (${t.approval} is distinct from 'emergency_override' or length(${t.decisionNote}) > 0)`,
    ),
    check(
      'job_change_orders_decided_check',
      sql`(${t.status} = 'pending') = (${t.decidedAt} is null)`,
    ),
    check('job_change_orders_title_check', sql`length(${t.title}) between 1 and 200`),
  ],
);

export interface ChangeOrderLineSnapshot {
  catalogItemId: string | null;
  itemType: (typeof CATALOG_ITEM_TYPES)[number];
  name: string;
  description: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  unitCost: string | null;
  taxTreatment: (typeof TAX_TREATMENTS)[number];
  lineTotalMinor: string;
}
