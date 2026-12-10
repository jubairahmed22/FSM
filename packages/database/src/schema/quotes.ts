import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  foreignKey,
  index,
  integer,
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
    /** The last issued revision number; 0 until first sent. */
    issuedRevision: integer().notNull().default(0),
    firstViewedAt: timestamp({ withTimezone: true }),
    lastViewedAt: timestamp({ withTimezone: true }),
    voidReason: text(),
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
    taxTreatment: text({ enum: TAX_TREATMENTS }).notNull(),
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
  ],
);
