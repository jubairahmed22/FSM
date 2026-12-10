import { z } from 'zod';
import { QUOTE_STATUSES } from '@fsm/domain';
import {
  CATALOG_ITEM_TYPES,
  DecimalAmountSchema,
  TAX_TREATMENTS,
  TaxRateSchema,
} from './catalog.js';
import { defineRoute } from './route.js';

const IsoDate = z.iso.date();
const Ref = z.object({ id: z.uuid(), name: z.string() });

/**
 * One line of a draft quote (QUO-002). When `catalogItemId` is set the server copies the item's
 * internal cost; the name, price and tax treatment sent here are what the customer sees.
 */
export const QuoteLineInputSchema = z
  .object({
    catalogItemId: z.uuid().nullable().default(null),
    itemType: z.enum(CATALOG_ITEM_TYPES),
    name: z.string().trim().min(1, 'Name the line').max(200),
    description: z.string().trim().max(2000).default(''),
    unit: z.string().trim().min(1).max(20).default('each'),
    quantity: DecimalAmountSchema.refine((v) => Number(v) > 0, 'Quantity must be above zero'),
    unitPrice: DecimalAmountSchema,
    taxTreatment: z.enum(TAX_TREATMENTS),
  })
  .meta({ id: 'QuoteLineInput' });

const Lines = z.array(QuoteLineInputSchema).max(100, 'A quote can have up to 100 lines');

const EditableFields = {
  serviceLocationId: z.uuid(),
  title: z.string().trim().min(1, 'Give the quote a title').max(200),
  message: z.string().trim().max(5000),
  terms: z.string().trim().max(10000),
  internalNotes: z.string().trim().max(10000),
  taxRate: TaxRateSchema,
  expiryDate: IsoDate,
  /** The complete, ordered list of lines; it replaces the current lines. */
  lines: Lines,
};

export const CreateQuoteSchema = z
  .object({
    customerId: z.uuid(),
    /** Creating a quote from a request moves the request to `quoted` (REQ-003, C-5). */
    requestId: z.uuid().nullable().default(null),
    ...EditableFields,
    message: EditableFields.message.default(''),
    terms: EditableFields.terms.default(''),
    internalNotes: EditableFields.internalNotes.default(''),
    /** Defaults to the organization's tax rate. */
    taxRate: EditableFields.taxRate.optional(),
    /** Defaults to today plus the organization's quote validity. */
    expiryDate: EditableFields.expiryDate.optional(),
    lines: Lines.default([]),
  })
  .meta({ id: 'CreateQuote' });

/** Only drafts can be edited. */
export const UpdateQuoteSchema = z
  .object(EditableFields)
  .partial()
  .extend({ version: z.int().min(1) })
  .meta({ id: 'UpdateQuote' });

export const VoidQuoteSchema = z
  .object({
    version: z.int().min(1),
    reason: z.string().trim().min(1, 'Give a reason').max(1000),
  })
  .meta({ id: 'VoidQuote' });

export const QuoteTotalsSchema = z
  .object({ subtotal: z.string(), discount: z.string(), tax: z.string(), total: z.string() })
  .meta({ id: 'QuoteTotals' });

export const QuoteLineSchema = z
  .object({
    id: z.uuid(),
    position: z.int(),
    catalogItemId: z.uuid().nullable(),
    itemType: z.enum(CATALOG_ITEM_TYPES),
    name: z.string(),
    description: z.string(),
    unit: z.string(),
    quantity: z.string(),
    unitPrice: z.string(),
    /** Present only for members with `service.manage`. */
    unitCost: z.string().nullable().optional(),
    taxTreatment: z.enum(TAX_TREATMENTS),
    /** Signed; discounts are negative. */
    lineTotal: z.string(),
  })
  .meta({ id: 'QuoteLine' });

export const QuoteSummarySchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    title: z.string(),
    status: z.enum(QUOTE_STATUSES),
    customer: Ref,
    request: z.object({ id: z.uuid(), number: z.string() }).nullable(),
    currency: z.string(),
    total: z.string(),
    issueDate: IsoDate,
    expiryDate: IsoDate,
    createdAt: z.iso.datetime({ offset: true }),
    statusChangedAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'QuoteSummary' });

export const QuoteSchema = QuoteSummarySchema.extend({
  serviceLocation: z.object({ id: z.uuid(), label: z.string() }),
  taxRate: z.string(),
  message: z.string(),
  terms: z.string(),
  internalNotes: z.string(),
  totals: QuoteTotalsSchema,
  lines: z.array(QuoteLineSchema),
  /** The last issued revision; 0 until first sent (C-1). */
  issuedRevision: z.int(),
  /** Engagement, not status (C-4). */
  firstViewedAt: z.iso.datetime({ offset: true }).nullable(),
  lastViewedAt: z.iso.datetime({ offset: true }).nullable(),
  voidReason: z.string().nullable(),
  createdBy: Ref.nullable(),
  version: z.int(),
  updatedAt: z.iso.datetime({ offset: true }),
}).meta({ id: 'Quote' });

export const QuoteListQuerySchema = z.object({
  q: z.string().trim().max(100).optional().describe('Matches number, title or customer name'),
  status: z
    .enum(['open', 'all', ...QUOTE_STATUSES])
    .default('open')
    .describe('`open` is draft, sent, changes requested and approved'),
  customerId: z.uuid().optional(),
  requestId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(100).optional().describe('The `nextCursor` of the previous page'),
});

export type Quote = z.infer<typeof QuoteSchema>;
export type QuoteSummary = z.infer<typeof QuoteSummarySchema>;
export type QuoteLine = z.infer<typeof QuoteLineSchema>;
export type QuoteLineInput = z.output<typeof QuoteLineInputSchema>;
export type CreateQuoteInput = z.output<typeof CreateQuoteSchema>;
export type UpdateQuoteInput = z.output<typeof UpdateQuoteSchema>;
export type VoidQuoteInput = z.output<typeof VoidQuoteSchema>;
export type QuoteListQuery = z.output<typeof QuoteListQuerySchema>;

const read = { kind: 'organization', permission: 'quote.read' } as const;
const params = z.object({ quoteId: z.uuid() });

export const quoteRoutes = {
  list: defineRoute({
    operationId: 'listQuotes',
    method: 'get',
    path: '/quotes',
    summary: 'Quotes, newest first, with filters',
    tags: ['Quotes'],
    access: read,
    request: { query: QuoteListQuerySchema },
    responses: {
      200: z.object({ data: z.array(QuoteSummarySchema), nextCursor: z.string().nullable() }),
    },
  }),
  create: defineRoute({
    operationId: 'createQuote',
    method: 'post',
    path: '/quotes',
    summary:
      'Create a draft quote with the next quote number (QUO-001); from a request needs `request.convert` (REQ-003)',
    tags: ['Quotes'],
    access: { kind: 'organization', permission: 'quote.create' },
    request: { body: CreateQuoteSchema },
    responses: { 201: QuoteSchema },
    errors: [409],
  }),
  get: defineRoute({
    operationId: 'getQuote',
    method: 'get',
    path: '/quotes/{quoteId}',
    summary: 'A quote with its lines and server-calculated totals',
    tags: ['Quotes'],
    access: read,
    request: { params },
    responses: { 200: QuoteSchema },
    errors: [404],
  }),
  update: defineRoute({
    operationId: 'updateQuote',
    method: 'patch',
    path: '/quotes/{quoteId}',
    summary: 'Edit a draft and replace its lines; totals are recalculated (QUO-002)',
    tags: ['Quotes'],
    access: { kind: 'organization', permission: 'quote.create' },
    request: { params, body: UpdateQuoteSchema },
    responses: { 200: QuoteSchema },
    errors: [404, 409],
  }),
  void: defineRoute({
    operationId: 'voidQuote',
    method: 'post',
    path: '/quotes/{quoteId}/void',
    summary: 'Invalidate a quote with a reason; it stays in history (PRD 7.2)',
    tags: ['Quotes'],
    access: { kind: 'organization', permission: 'quote.void' },
    request: { params, body: VoidQuoteSchema },
    responses: { 200: QuoteSchema },
    errors: [404, 409],
  }),
} as const;
