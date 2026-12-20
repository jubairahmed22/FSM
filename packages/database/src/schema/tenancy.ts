import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { citext, id, organizationId, timestamps } from './columns.js';
import { users } from './identity.js';

/** Tenant root. All business records belong to an organization (PRD 8.1). */
export const organizations = pgTable(
  'organizations',
  {
    id: id(),
    /** Legal name, shown on issued documents. */
    name: text().notNull(),
    displayName: text().notNull(),
    slug: text().notNull().unique(),
    /** ISO 3166-1 alpha-2. */
    countryCode: char({ length: 2 }).notNull(),
    /** ISO 4217. */
    defaultCurrency: char({ length: 3 }).notNull(),
    /** IANA time-zone identifier, e.g. America/Chicago. */
    timezone: text().notNull(),
    /** BCP 47 locale, e.g. en-US. */
    locale: text().notNull(),
    status: text({ enum: ['active', 'suspended', 'closed'] })
      .notNull()
      .default('active'),
    ...timestamps(),
  },
  (t) => [
    check('organizations_slug_check', sql`${t.slug} ~ '^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$'`),
    check('organizations_country_check', sql`${t.countryCode} ~ '^[A-Z]{2}$'`),
    check('organizations_currency_check', sql`${t.defaultCurrency} ~ '^[A-Z]{3}$'`),
    check('organizations_status_check', sql`${t.status} in ('active', 'suspended', 'closed')`),
  ],
);

/**
 * Branches. Every organization gets one default branch at creation so branch scoping (ORG-005,
 * P1) needs no backfill later.
 */
export const branches = pgTable(
  'branches',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    name: text().notNull(),
    timezone: text().notNull(),
    isDefault: boolean().notNull().default(false),
    /** ORG-005 address; optional, single-line parts. */
    line1: text(),
    line2: text(),
    city: text(),
    region: text(),
    postalCode: text(),
    countryCode: text(),
    /** The branch's working week; null means the organization's business hours. */
    workingHours: jsonb().$type<{ day: number; open: boolean; start: string; end: string }[]>(),
    status: text({ enum: ['active', 'archived'] })
      .notNull()
      .default('active'),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('branches_org_id_unique').on(t.organizationId, t.id),
    check('branches_status_check', sql`${t.status} in ('active', 'archived')`),
    check('branches_default_active_check', sql`not (${t.isDefault} and ${t.status} = 'archived')`),
    check('branches_name_check', sql`length(${t.name}) between 1 and 120`),
    check(
      'branches_working_hours_check',
      sql`${t.workingHours} is null or jsonb_array_length(${t.workingHours}) = 7`,
    ),
    unique('branches_org_name_unique').on(t.organizationId, t.name),
    uniqueIndex('branches_one_default_per_org')
      .on(t.organizationId)
      .where(sql`${t.isDefault}`),
  ],
);

/** Organization-scoped roles. System roles are seeded from @fsm/domain ROLE_TEMPLATES. */
export const roles = pgTable(
  'roles',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    /** Set for seeded system roles (owner, admin, ...); null for custom roles. */
    systemKey: text(),
    name: text().notNull(),
    description: text().notNull().default(''),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    check('roles_name_check', sql`length(${t.name}) between 1 and 60`),
    unique('roles_org_id_unique').on(t.organizationId, t.id),
    unique('roles_org_name_unique').on(t.organizationId, t.name),
    uniqueIndex('roles_org_system_key_unique')
      .on(t.organizationId, t.systemKey)
      .where(sql`${t.systemKey} is not null`),
  ],
);

/** Permission keys granted to a role. Keys are validated against the catalog in @fsm/domain. */
export const rolePermissions = pgTable(
  'role_permissions',
  {
    organizationId: organizationId(),
    roleId: uuid().notNull(),
    permissionKey: text().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.roleId, t.permissionKey] }),
    // Composite FK: a permission row can never point at another organization's role.
    foreignKey({
      name: 'role_permissions_role_fk',
      columns: [t.organizationId, t.roleId],
      foreignColumns: [roles.organizationId, roles.id],
    }).onDelete('cascade'),
    check('role_permissions_key_check', sql`${t.permissionKey} ~ '^[a-z_]+(\\.[a-z_]+)+$'`),
  ],
);

/** A user's access to one organization, with exactly one role (PRD 8.1). */
export const memberships = pgTable(
  'memberships',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    userId: uuid()
      .notNull()
      .references(() => users.id),
    roleId: uuid().notNull(),
    status: text({ enum: ['active', 'deactivated'] })
      .notNull()
      .default('active'),
    /** Employee profile (TEAM-001). */
    jobTitle: text().notNull().default(''),
    /** Free-form skill names, e.g. "Gas safe" (TEAM-001); used by advisory suggestions (P1). */
    skills: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /**
     * Personal working week (TEAM-002), same shape as the organization's business hours, in
     * the organization's time zone. Null means the organization's business hours apply.
     */
    workingHours: jsonb().$type<{ day: number; open: boolean; start: string; end: string }[]>(),
    /**
     * ORG-005 branch scope: the branches whose customers, requests, quotes, jobs and invoices
     * this member can see and change (row-level security). Null means every branch.
     */
    branchScope: uuid().array(),
    /** Optimistic concurrency for profile edits. */
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    check(
      'memberships_branch_scope_check',
      sql`${t.branchScope} is null or cardinality(${t.branchScope}) between 1 and 50`,
    ),
    unique('memberships_org_user_unique').on(t.organizationId, t.userId),
    unique('memberships_org_id_unique').on(t.organizationId, t.id),
    // The tenant guard resolves memberships by user on every authenticated request.
    index('memberships_user_idx').on(t.userId),
    foreignKey({
      name: 'memberships_role_fk',
      columns: [t.organizationId, t.roleId],
      foreignColumns: [roles.organizationId, roles.id],
    }),
    check('memberships_status_check', sql`${t.status} in ('active', 'deactivated')`),
    check(
      'memberships_working_hours_check',
      sql`${t.workingHours} is null or jsonb_array_length(${t.workingHours}) = 7`,
    ),
    check('memberships_skills_check', sql`cardinality(${t.skills}) <= 30`),
  ],
);

/**
 * Email invitations to join an organization with a role (ORG-003). Only a SHA-256 hash of the
 * single-use token is stored; the raw token exists only in the emailed link.
 */
export const invitations = pgTable(
  'invitations',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    email: citext().notNull(),
    roleId: uuid().notNull(),
    invitedByUserId: uuid()
      .notNull()
      .references(() => users.id),
    tokenHash: text().notNull().unique(),
    status: text({ enum: ['pending', 'accepted', 'revoked'] })
      .notNull()
      .default('pending'),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    acceptedAt: timestamp({ withTimezone: true }),
    acceptedByUserId: uuid().references(() => users.id),
    revokedAt: timestamp({ withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    unique('invitations_org_id_unique').on(t.organizationId, t.id),
    // One open invitation per address per organization; re-inviting replaces it.
    uniqueIndex('invitations_one_pending_per_email')
      .on(t.organizationId, t.email)
      .where(sql`${t.status} = 'pending'`),
    foreignKey({
      name: 'invitations_role_fk',
      columns: [t.organizationId, t.roleId],
      foreignColumns: [roles.organizationId, roles.id],
    }),
    check('invitations_status_check', sql`${t.status} in ('pending', 'accepted', 'revoked')`),
    check('invitations_token_hash_check', sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
  ],
);

export interface PostalAddress {
  line1: string;
  line2?: string;
  city: string;
  region?: string;
  postalCode?: string;
  countryCode: string;
}

/**
 * Business settings, one row per organization (ORG-002, CFG-001). Created with defaults at
 * provisioning. `version` supports optimistic concurrency between two people editing at once.
 */
export const organizationSettings = pgTable(
  'organization_settings',
  {
    organizationId: uuid()
      .primaryKey()
      .references(() => organizations.id),
    /** Seven entries, Monday to Sunday; validated by @fsm/domain businessHoursProblems. */
    businessHours: jsonb()
      .$type<{ day: number; open: boolean; start: string; end: string }[]>()
      .notNull(),
    serviceAddress: jsonb().$type<PostalAddress>(),
    contactEmail: citext(),
    contactPhone: text(),
    invoiceEmail: citext(),
    invoicePhone: text(),
    taxRegistrationNumber: text(),
    dateFormat: text({ enum: ['locale', 'dmy', 'mdy', 'ymd'] })
      .notNull()
      .default('locale'),
    timeFormat: text({ enum: ['locale', '12h', '24h'] })
      .notNull()
      .default('locale'),
    defaultVisitMinutes: integer().notNull().default(60),
    /** Percentage applied to new quotes and invoices until tax rules are decided (D-1). */
    defaultTaxRate: numeric({ precision: 7, scale: 4 }).notNull().default('0'),
    /** Days from the issue date until a new quote expires (QUO-001). */
    quoteValidityDays: integer().notNull().default(30),
    /** Days from the issue date until a new invoice is due (FIN-001). */
    invoiceDueDays: integer().notNull().default(14),
    /** NOT-002: email customers when a visit is booked, moved or cancelled (off until enabled). */
    customerVisitEmails: boolean().notNull().default(false),
    /** REQ-006: email the customer a receipt after a web request form submission (on until turned off). */
    customerRequestEmails: boolean().notNull().default(true),
    /** CUS-005: customers can sign in to the portal with a link sent to their email (off until enabled). */
    customerPortal: boolean().notNull().default(false),
    /** VIS-030: where customers leave a review (an https link); review requests need one. */
    reviewUrl: text(),
    /**
     * VIS-030: ask for a review this many days after a job is completed (0 = as soon as it is
     * completed). Null leaves review requests to staff.
     */
    reviewRequestDelayDays: integer(),
    /** When automatic review requests were turned on; jobs completed before then are left alone. */
    reviewRequestsAutoSince: timestamp({ withTimezone: true }),
    /**
     * QUO-007: `advisory` shows the deposit as due; `before_job` also stops a quote with an
     * unpaid deposit becoming a job unless someone records why.
     */
    depositPolicy: text({ enum: ['advisory', 'before_job'] })
      .notNull()
      .default('advisory'),
    /**
     * FIN-006 / CUS-003: customers may pay issued invoices online through the configured
     * payment provider. Has no effect while the server has no provider configured.
     */
    onlinePayments: boolean().notNull().default(false),
    /**
     * FIN-007: refunds of at least this amount wait for a second person to approve them. Null
     * (the default) means no approval step.
     */
    refundApprovalThreshold: numeric({ precision: 18, scale: 6 }),
    /**
     * PRD 5.2: quotes whose total is at least this need someone with "Approve quotes internally"
     * before they are sent. Null (the default) means no approval step.
     */
    quoteApprovalThreshold: numeric({ precision: 18, scale: 6 }),
    /** Printed at the bottom of quotes and invoices (ORG-004); snapshotted when a document is issued. */
    documentFooter: text(),
    /** Object-storage key of the current logo (ORG-004), under organizations/<id>/. */
    logoKey: text(),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    check(
      'organization_settings_business_hours_check',
      sql`jsonb_array_length(${t.businessHours}) = 7`,
    ),
    check(
      'organization_settings_date_format_check',
      sql`${t.dateFormat} in ('locale', 'dmy', 'mdy', 'ymd')`,
    ),
    check(
      'organization_settings_deposit_policy_check',
      sql`${t.depositPolicy} in ('advisory', 'before_job')`,
    ),
    check(
      'organization_settings_time_format_check',
      sql`${t.timeFormat} in ('locale', '12h', '24h')`,
    ),
    check(
      'organization_settings_footer_length_check',
      sql`char_length(${t.documentFooter}) <= 1000`,
    ),
    check(
      'organization_settings_logo_key_check',
      sql`${t.logoKey} like 'organizations/' || ${t.organizationId}::text || '/%'`,
    ),
    check('organization_settings_tax_rate_check', sql`${t.defaultTaxRate} between 0 and 100`),
    check('organization_settings_refund_threshold_check', sql`${t.refundApprovalThreshold} >= 0`),
    check('organization_settings_quote_threshold_check', sql`${t.quoteApprovalThreshold} >= 0`),
    check(
      'organization_settings_review_delay_check',
      sql`${t.reviewRequestDelayDays} between 0 and 30
        and (${t.reviewRequestDelayDays} is null) = (${t.reviewRequestsAutoSince} is null)`,
    ),
    check(
      'organization_settings_invoice_due_days_check',
      sql`${t.invoiceDueDays} between 0 and 365`,
    ),
    check(
      'organization_settings_quote_validity_check',
      sql`${t.quoteValidityDays} between 1 and 365`,
    ),
    check(
      'organization_settings_visit_minutes_check',
      sql`${t.defaultVisitMinutes} between 5 and 1440`,
    ),
  ],
);
