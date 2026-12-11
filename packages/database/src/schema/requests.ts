import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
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
import { serviceCategories } from './catalog.js';
import { customers, serviceLocations } from './crm.js';
import { branches, memberships, organizations } from './tenancy.js';

export const REQUEST_SOURCES = [
  'phone',
  'email',
  'walk_in',
  'website',
  'referral',
  'public_form',
  'other',
] as const;
export const PREFERRED_WINDOWS = ['any', 'morning', 'afternoon', 'evening'] as const;

/**
 * Incoming work (REQ-001/002). The number comes from document_sequences ('request'). The status
 * machine lives in @fsm/domain; the check constraint only guards the vocabulary.
 */
export const requests = pgTable(
  'requests',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    branchId: uuid().notNull(),
    number: text().notNull(),
    customerId: uuid().notNull(),
    serviceLocationId: uuid(),
    serviceCategoryId: uuid(),
    title: text().notNull(),
    description: text().notNull().default(''),
    source: text({ enum: REQUEST_SOURCES }).notNull(),
    preferredDate: date(),
    preferredWindow: text({ enum: PREFERRED_WINDOWS }).notNull().default('any'),
    /** When someone should next chase this lead, in the organization's calendar (REQ-005). */
    followUpOn: date(),
    status: text({
      enum: ['new', 'contacted', 'qualified', 'quoted', 'converted', 'declined', 'closed'],
    })
      .notNull()
      .default('new'),
    statusChangedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** Must be a member of this organization (composite FK to memberships). */
    assigneeUserId: uuid(),
    createdByUserId: uuid().references(() => users.id),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('requests_org_id_unique').on(t.organizationId, t.id),
    unique('requests_org_number_unique').on(t.organizationId, t.number),
    foreignKey({
      name: 'requests_branch_fk',
      columns: [t.organizationId, t.branchId],
      foreignColumns: [branches.organizationId, branches.id],
    }),
    foreignKey({
      name: 'requests_customer_fk',
      columns: [t.organizationId, t.customerId],
      foreignColumns: [customers.organizationId, customers.id],
    }),
    foreignKey({
      name: 'requests_location_fk',
      columns: [t.organizationId, t.serviceLocationId],
      foreignColumns: [serviceLocations.organizationId, serviceLocations.id],
    }),
    foreignKey({
      name: 'requests_category_fk',
      columns: [t.organizationId, t.serviceCategoryId],
      foreignColumns: [serviceCategories.organizationId, serviceCategories.id],
    }),
    foreignKey({
      name: 'requests_assignee_fk',
      columns: [t.organizationId, t.assigneeUserId],
      foreignColumns: [memberships.organizationId, memberships.userId],
    }),
    index('requests_org_status_idx').on(t.organizationId, t.status, t.id),
    index('requests_org_customer_idx').on(t.organizationId, t.customerId),
    index('requests_org_assignee_idx').on(t.organizationId, t.assigneeUserId),
    index('requests_org_follow_up_idx')
      .on(t.organizationId, t.followUpOn)
      .where(sql`${t.followUpOn} is not null`),
    check(
      'requests_status_check',
      sql`${t.status} in ('new', 'contacted', 'qualified', 'quoted', 'converted', 'declined', 'closed')`,
    ),
    check(
      'requests_source_check',
      sql`${t.source} in ('phone', 'email', 'walk_in', 'website', 'referral', 'public_form', 'other')`,
    ),
    check(
      'requests_window_check',
      sql`${t.preferredWindow} in ('any', 'morning', 'afternoon', 'evening')`,
    ),
    check('requests_title_check', sql`length(${t.title}) between 1 and 200`),
  ],
);

/**
 * Public request forms (REQ-004). The token is public by design (it appears in a link on the
 * business's website) and can be rotated; it only lets someone submit a request.
 */
export const requestForms = pgTable(
  'request_forms',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    token: text().notNull().unique(),
    name: text().notNull(),
    enabled: boolean().notNull().default(true),
    serviceCategoryId: uuid(),
    /** Shown above the form, e.g. response times. */
    introText: text().notNull().default(''),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('request_forms_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'request_forms_category_fk',
      columns: [t.organizationId, t.serviceCategoryId],
      foreignColumns: [serviceCategories.organizationId, serviceCategories.id],
    }),
    check('request_forms_token_check', sql`length(${t.token}) >= 32`),
    check('request_forms_name_check', sql`length(${t.name}) between 1 and 120`),
  ],
);
