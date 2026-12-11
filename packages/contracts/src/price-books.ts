import { z } from 'zod';
import { DecimalAmountSchema } from './catalog.js';
import { defineRoute } from './route.js';

const LocalDate = z.iso.date();
const Instant = z.iso.datetime({ offset: true });

/**
 * Price books (CAT-005): alternative catalog prices for a branch, a customer segment (a customer
 * tag) and/or an effective date range. The most specific applicable book wins, then the most
 * recent; an item a book does not list falls through to the next book, then the catalog price.
 */
const BookFields = {
  name: z.string().trim().min(1, 'Enter a name').max(120),
  branchId: z.uuid().nullable(),
  /** Applies to customers with this tag; null for everyone. */
  customerTag: z.string().trim().min(1).max(50).nullable(),
  effectiveFrom: LocalDate.nullable(),
  effectiveTo: LocalDate.nullable(),
};

const datesInOrder = (b: { effectiveFrom?: string | null; effectiveTo?: string | null }) =>
  !b.effectiveFrom || !b.effectiveTo || b.effectiveFrom <= b.effectiveTo;
const datesIssue = { message: 'End on or after the start date', path: ['effectiveTo'] };

export const PriceBookEntryInputSchema = z
  .object({ catalogItemId: z.uuid(), unitPrice: DecimalAmountSchema })
  .meta({ id: 'PriceBookEntryInput' });

const Entries = z
  .array(PriceBookEntryInputSchema)
  .max(1000)
  .refine(
    (es) => new Set(es.map((e) => e.catalogItemId)).size === es.length,
    'Each item can have one price per book',
  );

export const CreatePriceBookSchema = z
  .object({
    ...BookFields,
    branchId: BookFields.branchId.default(null),
    customerTag: BookFields.customerTag.default(null),
    effectiveFrom: BookFields.effectiveFrom.default(null),
    effectiveTo: BookFields.effectiveTo.default(null),
    entries: Entries.default([]),
  })
  .refine(datesInOrder, datesIssue)
  .meta({ id: 'CreatePriceBook' });

/** `entries`, when sent, replaces the book's prices. */
export const UpdatePriceBookSchema = z
  .object({ ...BookFields, status: z.enum(['active', 'archived']), entries: Entries })
  .partial()
  .extend({ version: z.int().min(1) })
  .refine(datesInOrder, datesIssue)
  .meta({ id: 'UpdatePriceBook' });

export const PriceBookSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    branch: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    customerTag: z.string().nullable(),
    effectiveFrom: LocalDate.nullable(),
    effectiveTo: LocalDate.nullable(),
    status: z.enum(['active', 'archived']),
    entries: z.array(
      z.object({ catalogItemId: z.uuid(), itemName: z.string(), unitPrice: z.string() }),
    ),
    version: z.int(),
    updatedAt: Instant,
  })
  .meta({ id: 'PriceBook' });

export const PriceQuerySchema = z.object({
  customerId: z.uuid(),
  /** Defaults to today in the organization's time zone. */
  date: LocalDate.optional(),
});

export const ResolvedPricesSchema = z
  .object({
    customerId: z.uuid(),
    date: LocalDate,
    prices: z.array(
      z.object({
        catalogItemId: z.uuid(),
        unitPrice: z.string(),
        priceBook: z.object({ id: z.uuid(), name: z.string() }).nullable(),
      }),
    ),
  })
  .meta({ id: 'ResolvedPrices' });

export type CreatePriceBookInput = z.output<typeof CreatePriceBookSchema>;
export type UpdatePriceBookInput = z.output<typeof UpdatePriceBookSchema>;
export type PriceBook = z.infer<typeof PriceBookSchema>;
export type PriceQuery = z.output<typeof PriceQuerySchema>;
export type ResolvedPrices = z.infer<typeof ResolvedPricesSchema>;

const read = { kind: 'organization', permission: 'service.read' } as const;
const manage = { kind: 'organization', permission: 'service.manage' } as const;
const params = z.object({ priceBookId: z.uuid() });

export const priceBookRoutes = {
  list: defineRoute({
    operationId: 'listPriceBooks',
    method: 'get',
    path: '/catalog/price-books',
    summary: 'Price books with their prices (CAT-005)',
    tags: ['Catalog'],
    access: read,
    request: { query: z.object({ status: z.enum(['active', 'archived', 'all']).default('all') }) },
    responses: { 200: z.object({ data: z.array(PriceBookSchema) }) },
  }),
  create: defineRoute({
    operationId: 'createPriceBook',
    method: 'post',
    path: '/catalog/price-books',
    summary: 'Create a price book; 409 if the name is taken',
    tags: ['Catalog'],
    access: manage,
    request: { body: CreatePriceBookSchema },
    responses: { 201: PriceBookSchema },
    errors: [409],
  }),
  update: defineRoute({
    operationId: 'updatePriceBook',
    method: 'patch',
    path: '/catalog/price-books/{priceBookId}',
    summary:
      'Change a price book’s scope or prices, or archive it; documents keep the prices they were saved with',
    tags: ['Catalog'],
    access: manage,
    request: { params, body: UpdatePriceBookSchema },
    responses: { 200: PriceBookSchema },
    errors: [404, 409],
  }),
  resolve: defineRoute({
    operationId: 'resolvePrices',
    method: 'get',
    path: '/catalog/prices',
    summary:
      'The price of every active catalog item for a customer on a date, with the price book it came from (CAT-005)',
    tags: ['Catalog'],
    access: read,
    request: { query: PriceQuerySchema },
    responses: { 200: ResolvedPricesSchema },
    errors: [404],
  }),
} as const;
