import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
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
import { citext, id, organizationId, timestamps } from './columns.js';
import { users } from './identity.js';
import { branches, organizations } from './tenancy.js';

/** CRM-005: how a customer's service-email consent was last set. */
export const SERVICE_EMAIL_SOURCES = ['staff', 'import', 'customer_link', 'request_form'] as const;

/**
 * Customers (CRM-001). Individuals and businesses share one table; `display_name` is derived by
 * the API. `phone_digits` holds digits only so duplicate checks ignore formatting.
 */
export const customers = pgTable(
  'customers',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    /** Branch scope (C-8): every customer starts on the default branch. */
    branchId: uuid().notNull(),
    customerType: text({ enum: ['individual', 'business'] }).notNull(),
    displayName: text().notNull(),
    firstName: text(),
    lastName: text(),
    companyName: text(),
    email: citext(),
    phone: text(),
    phoneDigits: text(),
    tags: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Internal only; never shown on customer-facing pages (PRD 6.2). */
    internalNotes: text().notNull().default(''),
    /**
     * NOT-002 consent for automatic service emails (visit confirmations). Documents the team
     * sends on purpose (quotes, invoices, shared reports) are transactional and not affected.
     */
    serviceEmails: boolean().notNull().default(true),
    /**
     * CRM-005: who last set `serviceEmails` and when. Null while the customer still has the
     * default from creation.
     */
    serviceEmailsSource: text({ enum: SERVICE_EMAIL_SOURCES }),
    serviceEmailsChangedAt: timestamp({ withTimezone: true }),
    serviceEmailsChangedByUserId: uuid().references(() => users.id),
    /** CRM-006 (ADR-0004): custom field values keyed by definition id. */
    customFields: jsonb()
      .$type<Record<string, string | boolean>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    status: text({ enum: ['active', 'archived'] })
      .notNull()
      .default('active'),
    archivedAt: timestamp({ withTimezone: true }),
    createdByUserId: uuid().references(() => users.id),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('customers_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'customers_branch_fk',
      columns: [t.organizationId, t.branchId],
      foreignColumns: [branches.organizationId, branches.id],
    }),
    index('customers_org_name_idx').on(t.organizationId, t.displayName, t.id),
    index('customers_org_created_idx').on(t.organizationId, t.createdAt, t.id),
    index('customers_org_email_idx').on(t.organizationId, t.email),
    index('customers_org_phone_idx').on(t.organizationId, t.phoneDigits),
    check('customers_type_check', sql`${t.customerType} in ('individual', 'business')`),
    check('customers_status_check', sql`${t.status} in ('active', 'archived')`),
    check('customers_custom_fields_check', sql`jsonb_typeof(${t.customFields}) = 'object'`),
    check(
      'customers_service_emails_source_check',
      sql`(${t.serviceEmailsSource} is null) = (${t.serviceEmailsChangedAt} is null) and (${t.serviceEmailsSource} is null or ${t.serviceEmailsSource} in ('staff', 'import', 'customer_link', 'request_form'))`,
    ),
    check(
      'customers_names_check',
      sql`(${t.customerType} = 'business' and ${t.companyName} is not null) or (${t.customerType} = 'individual' and (${t.firstName} is not null or ${t.lastName} is not null))`,
    ),
  ],
);

/** Contact people for a customer (CRM-002). At most one primary contact per customer. */
export const customerContacts = pgTable(
  'customer_contacts',
  {
    id: id(),
    organizationId: organizationId(),
    customerId: uuid().notNull(),
    name: text().notNull(),
    jobTitle: text(),
    email: citext(),
    phone: text(),
    isPrimary: boolean().notNull().default(false),
    ...timestamps(),
  },
  (t) => [
    unique('customer_contacts_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'customer_contacts_customer_fk',
      columns: [t.organizationId, t.customerId],
      foreignColumns: [customers.organizationId, customers.id],
    }).onDelete('cascade'),
    index('customer_contacts_customer_idx').on(t.organizationId, t.customerId),
    uniqueIndex('customer_contacts_one_primary')
      .on(t.customerId)
      .where(sql`${t.isPrimary}`),
  ],
);

/** Sites where work happens (CRM-002). Jobs reference a specific location (EPIC-07). */
export const serviceLocations = pgTable(
  'service_locations',
  {
    id: id(),
    organizationId: organizationId(),
    customerId: uuid().notNull(),
    name: text(),
    line1: text().notNull(),
    line2: text(),
    city: text().notNull(),
    region: text(),
    postalCode: text(),
    countryCode: text().notNull(),
    /** IANA zone; defaults to the organization's when not given. */
    timezone: text().notNull(),
    latitude: numeric({ precision: 9, scale: 6 }),
    longitude: numeric({ precision: 9, scale: 6 }),
    accessInstructions: text().notNull().default(''),
    status: text({ enum: ['active', 'inactive'] })
      .notNull()
      .default('active'),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('service_locations_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'service_locations_customer_fk',
      columns: [t.organizationId, t.customerId],
      foreignColumns: [customers.organizationId, customers.id],
    }),
    index('service_locations_customer_idx').on(t.organizationId, t.customerId),
    check('service_locations_status_check', sql`${t.status} in ('active', 'inactive')`),
    check('service_locations_country_check', sql`${t.countryCode} ~ '^[A-Z]{2}$'`),
    check(
      'service_locations_geo_check',
      sql`(${t.latitude} is null) = (${t.longitude} is null) and (${t.latitude} is null or (${t.latitude} between -90 and 90 and ${t.longitude} between -180 and 180))`,
    ),
  ],
);

/** Internal notes on a customer's timeline (customer.note.create). Append-only in the app. */
export const customerNotes = pgTable(
  'customer_notes',
  {
    id: id(),
    organizationId: organizationId(),
    customerId: uuid().notNull(),
    authorUserId: uuid()
      .notNull()
      .references(() => users.id),
    body: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'customer_notes_customer_fk',
      columns: [t.organizationId, t.customerId],
      foreignColumns: [customers.organizationId, customers.id],
    }),
    index('customer_notes_customer_idx').on(t.organizationId, t.customerId, t.createdAt),
    check('customer_notes_body_check', sql`length(${t.body}) between 1 and 10000`),
  ],
);
