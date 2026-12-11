import { sql } from 'drizzle-orm';
import {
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
import { branches, organizations } from './tenancy.js';

/** Groups services for quoting and requests (CAT-001). */
export const serviceCategories = pgTable(
  'service_categories',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    name: text().notNull(),
    description: text().notNull().default(''),
    status: text({ enum: ['active', 'archived'] })
      .notNull()
      .default('active'),
    archivedAt: timestamp({ withTimezone: true }),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('service_categories_org_id_unique').on(t.organizationId, t.id),
    unique('service_categories_org_name_unique').on(t.organizationId, t.name),
    check('service_categories_status_check', sql`${t.status} in ('active', 'archived')`),
    check('service_categories_name_check', sql`length(${t.name}) between 1 and 120`),
  ],
);

export const CATALOG_ITEM_TYPES = ['service', 'material', 'fee', 'discount'] as const;
export const TAX_TREATMENTS = ['taxable', 'exempt'] as const;

/**
 * Reusable priced items (CAT-001..003). Tax is calculated from `tax_treatment`, never entered as a
 * line (ruling C-6). `unit_price` is numeric(18,6) so sub-cent unit prices work (C-11); documents
 * copy the price when a line is created, so later edits and archiving never change history.
 */
export const catalogItems = pgTable(
  'catalog_items',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    categoryId: uuid(),
    itemType: text({ enum: CATALOG_ITEM_TYPES }).notNull(),
    name: text().notNull(),
    description: text().notNull().default(''),
    /** e.g. "each", "hour", "m²". */
    unit: text().notNull().default('each'),
    unitPrice: numeric({ precision: 18, scale: 6 }).notNull(),
    /** Internal only; never shown to customers (CAT-003). */
    internalCost: numeric({ precision: 18, scale: 6 }),
    taxTreatment: text({ enum: TAX_TREATMENTS }).notNull().default('taxable'),
    defaultDurationMinutes: integer(),
    status: text({ enum: ['active', 'archived'] })
      .notNull()
      .default('active'),
    archivedAt: timestamp({ withTimezone: true }),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('catalog_items_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'catalog_items_category_fk',
      columns: [t.organizationId, t.categoryId],
      foreignColumns: [serviceCategories.organizationId, serviceCategories.id],
    }),
    index('catalog_items_org_name_idx').on(t.organizationId, t.name),
    index('catalog_items_category_idx').on(t.organizationId, t.categoryId),
    check(
      'catalog_items_type_check',
      sql`${t.itemType} in ('service', 'material', 'fee', 'discount')`,
    ),
    check('catalog_items_tax_check', sql`${t.taxTreatment} in ('taxable', 'exempt')`),
    check('catalog_items_status_check', sql`${t.status} in ('active', 'archived')`),
    check('catalog_items_name_check', sql`length(${t.name}) between 1 and 200`),
    // Discounts are entered as positive amounts and subtracted; other types are never negative.
    check('catalog_items_price_check', sql`${t.unitPrice} >= 0`),
    check('catalog_items_cost_check', sql`${t.internalCost} is null or ${t.internalCost} >= 0`),
    check(
      'catalog_items_duration_check',
      sql`${t.defaultDurationMinutes} is null or ${t.defaultDurationMinutes} between 1 and 10080`,
    ),
  ],
);

/**
 * Price books (CAT-005): alternative prices for catalog items, limited to a branch, a customer
 * segment (a customer tag) and/or an effective date range. Selection rules live in
 * @fsm/domain (`rankPriceBooks`); documents copy the price and the book's name per line.
 */
export const priceBooks = pgTable(
  'price_books',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    name: text().notNull(),
    branchId: uuid(),
    customerTag: text(),
    effectiveFrom: date({ mode: 'string' }),
    effectiveTo: date({ mode: 'string' }),
    status: text({ enum: ['active', 'archived'] })
      .notNull()
      .default('active'),
    archivedAt: timestamp({ withTimezone: true }),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('price_books_org_id_unique').on(t.organizationId, t.id),
    unique('price_books_org_name_unique').on(t.organizationId, t.name),
    foreignKey({
      name: 'price_books_branch_fk',
      columns: [t.organizationId, t.branchId],
      foreignColumns: [branches.organizationId, branches.id],
    }),
    check('price_books_status_check', sql`${t.status} in ('active', 'archived')`),
    check('price_books_name_check', sql`length(${t.name}) between 1 and 120`),
    check(
      'price_books_tag_check',
      sql`${t.customerTag} is null or length(${t.customerTag}) between 1 and 50`,
    ),
    check(
      'price_books_dates_check',
      sql`${t.effectiveFrom} is null or ${t.effectiveTo} is null or ${t.effectiveFrom} <= ${t.effectiveTo}`,
    ),
  ],
);

export const priceBookEntries = pgTable(
  'price_book_entries',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    priceBookId: uuid().notNull(),
    catalogItemId: uuid().notNull(),
    unitPrice: numeric({ precision: 18, scale: 6 }).notNull(),
    ...timestamps(),
  },
  (t) => [
    unique('price_book_entries_item_unique').on(t.organizationId, t.priceBookId, t.catalogItemId),
    foreignKey({
      name: 'price_book_entries_book_fk',
      columns: [t.organizationId, t.priceBookId],
      foreignColumns: [priceBooks.organizationId, priceBooks.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'price_book_entries_item_fk',
      columns: [t.organizationId, t.catalogItemId],
      foreignColumns: [catalogItems.organizationId, catalogItems.id],
    }),
    check('price_book_entries_price_check', sql`${t.unitPrice} >= 0`),
  ],
);
