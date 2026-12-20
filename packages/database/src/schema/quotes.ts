import { sql } from 'drizzle-orm';
import {
  boolean,
  bigint,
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
  uuid,
} from 'drizzle-orm/pg-core';
import { id, organizationId, timestamps } from './columns.js';
import { users } from './identity.js';
import { CATALOG_ITEM_TYPES, catalogItems, TAX_TREATMENTS } from './catalog.js';
import { customers, serviceLocations } from './crm.js';
import { requests } from './requests.js';
import { branches, organizations } from './tenancy.js';

export const QUOTE_STATUSES = [
  'draft',
  'sent',
  'changes_requested',
  'approved',
  'declined',
  'expired',
  'converted',
  'voided',
] as const;

/**
 * Quotes (QUO-001/002, PRD 7.2). The working copy (header + quote_line_items) is editable only
 * while `status = 'draft'`; issued revisions are frozen copies (ruling C-1, Sprint 6).
 * Totals are integer minor units computed by @fsm/domain computeTotals (C-11); viewing is
 * tracked by timestamps, not a status (C-4).
 */
export const quotes = pgTable(
  'quotes',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    branchId: uuid().notNull(),
    number: text().notNull(),
    customerId: uuid().notNull(),
    serviceLocationId: uuid().notNull(),
    requestId: uuid(),
    title: text().notNull(),
    status: text({ enum: QUOTE_STATUSES }).notNull().default('draft'),
    statusChangedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    currency: text().notNull(),
    issueDate: date().notNull(),
    expiryDate: date().notNull(),
    /** Percentage, e.g. 8.875. Pending the launch jurisdiction's tax rules (D-1). */
    taxRate: numeric({ precision: 7, scale: 4 }).notNull().default('0'),
    /** Shown to the customer. */
    message: text().notNull().default(''),
    terms: text().notNull().default(''),
    /** Never shown to the customer (QUO-003). */
    internalNotes: text().notNull().default(''),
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
    /**
     * QUO-007: deposit asked for on approval, frozen into each issued revision. `percent` is a
     * share of the accepted total; `fixed` is an amount in minor units, capped at that total.
     */
    depositType: text({ enum: ['none', 'percent', 'fixed'] })
      .notNull()
      .default('none'),
    depositPercent: numeric({ precision: 5, scale: 2 }),
    depositAmountMinor: bigint({ mode: 'bigint' }),
    /** The last issued revision number; 0 until first sent. */
    issuedRevision: integer().notNull().default(0),
    firstViewedAt: timestamp({ withTimezone: true }),
    lastViewedAt: timestamp({ withTimezone: true }),
    voidReason: text(),
    /**
     * PRD 5.2: the quote version an approver signed off. Any later edit raises `version`, so the
     * approval no longer matches and is needed again.
     */
    internalApprovedVersion: integer(),
    internalApprovedByUserId: uuid().references(() => users.id),
    internalApprovedAt: timestamp({ withTimezone: true }),
    /** When someone without approval rights last asked for it. */
    internalApprovalRequestedAt: timestamp({ withTimezone: true }),
    createdByUserId: uuid().references(() => users.id),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('quotes_org_id_unique').on(t.organizationId, t.id),
    unique('quotes_org_number_unique').on(t.organizationId, t.number),
    foreignKey({
      name: 'quotes_branch_fk',
      columns: [t.organizationId, t.branchId],
      foreignColumns: [branches.organizationId, branches.id],
    }),
    foreignKey({
      name: 'quotes_customer_fk',
      columns: [t.organizationId, t.customerId],
      foreignColumns: [customers.organizationId, customers.id],
    }),
    foreignKey({
      name: 'quotes_location_fk',
      columns: [t.organizationId, t.serviceLocationId],
      foreignColumns: [serviceLocations.organizationId, serviceLocations.id],
    }),
    foreignKey({
      name: 'quotes_request_fk',
      columns: [t.organizationId, t.requestId],
      foreignColumns: [requests.organizationId, requests.id],
    }),
    index('quotes_org_status_idx').on(t.organizationId, t.status, t.id),
    index('quotes_org_customer_idx').on(t.organizationId, t.customerId),
    index('quotes_org_request_idx').on(t.organizationId, t.requestId),
    check(
      'quotes_status_check',
      sql`${t.status} in ('draft', 'sent', 'changes_requested', 'approved', 'declined', 'expired', 'converted', 'voided')`,
    ),
    check('quotes_title_check', sql`length(${t.title}) between 1 and 200`),
    check('quotes_currency_check', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check('quotes_dates_check', sql`${t.expiryDate} >= ${t.issueDate}`),
    check('quotes_tax_rate_check', sql`${t.taxRate} between 0 and 100`),
    check(
      'quotes_deposit_check',
      sql`(${t.depositType} = 'none' and ${t.depositPercent} is null and ${t.depositAmountMinor} is null) or (${t.depositType} = 'percent' and ${t.depositPercent} > 0 and ${t.depositPercent} <= 100 and ${t.depositAmountMinor} is null) or (${t.depositType} = 'fixed' and ${t.depositPercent} is null and ${t.depositAmountMinor} > 0)`,
    ),
    check(
      'quotes_totals_check',
      sql`${t.subtotalMinor} >= 0 and ${t.discountMinor} >= 0 and ${t.taxMinor} >= 0 and ${t.totalMinor} = ${t.subtotalMinor} - ${t.discountMinor} + ${t.taxMinor}`,
    ),
    check(
      'quotes_void_reason_check',
      sql`(${t.status} = 'voided') = (${t.voidReason} is not null)`,
    ),
  ],
);

/**
 * Line items of a quote's working copy (QUO-002). Name, price, cost and tax treatment are
 * copied from the catalog when the line is added, so later catalog edits never change a quote.
 */
export const quoteLineItems = pgTable(
  'quote_line_items',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    quoteId: uuid().notNull(),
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
    /**
     * CAT-005: the price book the unit price came from when the line was saved; the name is a
     * snapshot, so renaming or archiving the book never changes history. Null: catalog or
     * hand-entered price.
     */
    priceBookId: uuid(),
    priceBookName: text(),
    taxTreatment: text({ enum: TAX_TREATMENTS }).notNull(),
    /** An add-on the customer may choose at approval; left out of the totals (QUO-006). */
    optional: boolean().notNull().default(false),
    /** Signed: discounts are negative. */
    lineTotalMinor: bigint({ mode: 'bigint' }).notNull(),
    ...timestamps(),
  },
  (t) => [
    unique('quote_line_items_position_unique').on(t.organizationId, t.quoteId, t.position),
    foreignKey({
      name: 'quote_line_items_quote_fk',
      columns: [t.organizationId, t.quoteId],
      foreignColumns: [quotes.organizationId, quotes.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'quote_line_items_catalog_fk',
      columns: [t.organizationId, t.catalogItemId],
      foreignColumns: [catalogItems.organizationId, catalogItems.id],
    }),
    check(
      'quote_line_items_type_check',
      sql`${t.itemType} in ('service', 'material', 'fee', 'discount')`,
    ),
    check('quote_line_items_tax_check', sql`${t.taxTreatment} in ('taxable', 'exempt')`),
    check('quote_line_items_name_check', sql`length(${t.name}) between 1 and 200`),
    check('quote_line_items_quantity_check', sql`${t.quantity} > 0`),
    check('quote_line_items_price_check', sql`${t.unitPrice} >= 0`),
    check('quote_line_items_position_check', sql`${t.position} >= 0`),
    check(
      'quote_line_items_optional_check',
      sql`not (${t.optional} and ${t.itemType} = 'discount')`,
    ),
  ],
);

/**
 * Issued revisions (ruling C-1, QUO-003/006). Sending freezes the customer-facing document as
 * revision N; rows are never updated or deleted, so what the customer saw and approved is
 * always reproducible. The snapshot holds no internal notes or costs.
 */
export const quoteRevisions = pgTable(
  'quote_revisions',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    quoteId: uuid().notNull(),
    revision: integer().notNull(),
    /** The customer-facing document (QuoteDocument in @fsm/contracts). */
    snapshot: jsonb().$type<Record<string, unknown>>().notNull(),
    totalMinor: bigint({ mode: 'bigint' }).notNull(),
    issuedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    issuedByUserId: uuid().references(() => users.id),
  },
  (t) => [
    unique('quote_revisions_number_unique').on(t.organizationId, t.quoteId, t.revision),
    foreignKey({
      name: 'quote_revisions_quote_fk',
      columns: [t.organizationId, t.quoteId],
      foreignColumns: [quotes.organizationId, quotes.id],
    }),
    check('quote_revisions_revision_check', sql`${t.revision} >= 1`),
  ],
);

/**
 * Customer links (QUO-003). Only a SHA-256 hash of the random token is stored; links are
 * revoked, never deleted. A new send or share revokes the previous link.
 */
export const quoteLinks = pgTable(
  'quote_links',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    quoteId: uuid().notNull(),
    tokenHash: text().notNull().unique('quote_links_token_hash_unique'),
    createdByUserId: uuid().references(() => users.id),
    revokedAt: timestamp({ withTimezone: true }),
    lastUsedAt: timestamp({ withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    unique('quote_links_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'quote_links_quote_fk',
      columns: [t.organizationId, t.quoteId],
      foreignColumns: [quotes.organizationId, quotes.id],
    }),
    index('quote_links_quote_idx').on(t.organizationId, t.quoteId),
    check('quote_links_token_hash_check', sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
  ],
);

export const QUOTE_RESPONSE_ACTIONS = ['approved', 'changes_requested', 'declined'] as const;

/**
 * Customer responses (QUO-004). Each is tied to one issued revision and records who answered,
 * when and through which link. Rows are never updated or deleted.
 */
export const quoteResponses = pgTable(
  'quote_responses',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    quoteId: uuid().notNull(),
    revision: integer().notNull(),
    linkId: uuid().notNull(),
    action: text({ enum: QUOTE_RESPONSE_ACTIONS }).notNull(),
    signerName: text().notNull(),
    comment: text().notNull().default(''),
    /** Approvals: indexes of the revision's optional lines the customer chose (QUO-006). */
    selectedOptions: integer()
      .array()
      .notNull()
      .default(sql`'{}'::integer[]`),
    /** Approvals: the revision total with the chosen options, in minor units. */
    acceptedTotalMinor: bigint({ mode: 'bigint' }),
    /** QUO-007: the deposit due for this approval, from the revision's rule; null if none. */
    depositMinor: bigint({ mode: 'bigint' }),
    ipAddress: text(),
    userAgent: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'quote_responses_revision_fk',
      columns: [t.organizationId, t.quoteId, t.revision],
      foreignColumns: [
        quoteRevisions.organizationId,
        quoteRevisions.quoteId,
        quoteRevisions.revision,
      ],
    }),
    foreignKey({
      name: 'quote_responses_link_fk',
      columns: [t.organizationId, t.linkId],
      foreignColumns: [quoteLinks.organizationId, quoteLinks.id],
    }),
    index('quote_responses_quote_idx').on(t.organizationId, t.quoteId),
    check(
      'quote_responses_action_check',
      sql`${t.action} in ('approved', 'changes_requested', 'declined')`,
    ),
    check('quote_responses_signer_check', sql`length(${t.signerName}) between 1 and 200`),
  ],
);
