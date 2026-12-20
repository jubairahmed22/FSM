import { z } from 'zod';
import { DATE_FORMATS, PAYMENT_METHODS, QUOTE_STATUSES } from '@fsm/domain';
import {
  CATALOG_ITEM_TYPES,
  DecimalAmountSchema,
  TAX_TREATMENTS,
  TaxRateSchema,
} from './catalog.js';
import { defineRoute } from './route.js';
import { PostalAddressSchema } from './settings.js';

const IsoDate = z.iso.date();
const Ref = z.object({ id: z.uuid(), name: z.string() });

/**
 * One line of a draft quote, job or invoice (QUO-002). When `catalogItemId` is set the server
 * copies the item's internal cost; the name, price and tax treatment sent here are what the
 * customer sees.
 */
export const DocumentLineInputSchema = z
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
  .meta({ id: 'DocumentLineInput' });

/** A quote line may also be an optional add-on the customer chooses when approving (QUO-006). */
export const QuoteLineInputSchema = DocumentLineInputSchema.extend({
  optional: z.boolean().default(false),
})
  .refine((l) => !(l.optional && l.itemType === 'discount'), {
    message: 'A discount cannot be optional',
    path: ['optional'],
  })
  .meta({ id: 'QuoteLineInput' });

const Lines = z.array(QuoteLineInputSchema).max(100, 'A quote can have up to 100 lines');

/** QUO-007: the deposit asked for on approval. */
export const DepositRuleSchema = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('none') }),
    z.object({
      type: z.literal('percent'),
      /** Share of the accepted total, above 0 and at most 100, up to two decimals. */
      percent: z
        .string()
        .trim()
        .regex(/^\d{1,3}(\.\d{1,2})?$/, 'Enter a percentage such as 25 or 12.5'),
    }),
    z.object({ type: z.literal('fixed'), amount: DecimalAmountSchema }),
  ])
  .meta({ id: 'DepositRule' });

export const DEPOSIT_STATES = [
  'not_required',
  'on_approval',
  'due',
  'received',
  'applied',
] as const;

export const QuoteDepositStatusSchema = z
  .object({
    /**
     * `on_approval`: asked for, quote not approved yet; `due`: approved, nothing recorded;
     * `received`: recorded; `applied`: taken off the job's invoice as a payment.
     */
    state: z.enum(DEPOSIT_STATES),
    /** On the accepted total once approved, otherwise on the quote total; null if none. */
    amount: z.string().nullable(),
    received: z
      .object({
        amount: z.string(),
        method: z.enum(PAYMENT_METHODS),
        receivedOn: IsoDate,
        reference: z.string(),
        recordedBy: Ref.nullable(),
      })
      .nullable(),
    appliedTo: z.object({ id: z.uuid(), number: z.string() }).nullable(),
  })
  .meta({ id: 'QuoteDepositStatus' });

export const RecordQuoteDepositSchema = z
  .object({
    amount: DecimalAmountSchema.refine((v) => Number(v) > 0, 'Enter an amount above zero'),
    method: z.enum(PAYMENT_METHODS),
    receivedOn: IsoDate,
    reference: z.string().trim().max(200).default(''),
  })
  .meta({ id: 'RecordQuoteDeposit' });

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
  deposit: DepositRuleSchema,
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
    deposit: DepositRuleSchema.default({ type: 'none' }),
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

export const DocumentLineSchema = z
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
  .meta({ id: 'DocumentLine' });

export const QuoteLineSchema = DocumentLineSchema.extend({
  /** Left out of the totals unless the customer chooses it (QUO-006). */
  optional: z.boolean(),
  /**
   * CAT-005: the price book the unit price matched when the line was saved; null for the
   * catalog price or a price entered by hand. Internal; not on customer documents.
   */
  priceBook: z.object({ id: z.uuid(), name: z.string() }).nullable(),
}).meta({ id: 'QuoteLine' });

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

export const QuoteResponseSchema = z
  .object({
    revision: z.int(),
    action: z.enum(['approved', 'changes_requested', 'declined']),
    signerName: z.string(),
    comment: z.string(),
    at: z.iso.datetime({ offset: true }),
    /** Approvals: indexes into the revision's lines of the optional items chosen (QUO-006). */
    selectedOptions: z.array(z.int()),
    /** Approvals: the total with the chosen options; null for other answers. */
    acceptedTotal: z.string().nullable(),
    /** Approvals: the deposit due on the accepted total (QUO-007); null if none. */
    depositDue: z.string().nullable(),
  })
  .meta({ id: 'QuoteResponse' });

export const QuoteSchema = QuoteSummarySchema.extend({
  serviceLocation: z.object({ id: z.uuid(), label: z.string() }),
  taxRate: z.string(),
  message: z.string(),
  terms: z.string(),
  internalNotes: z.string(),
  totals: QuoteTotalsSchema,
  lines: z.array(QuoteLineSchema),
  deposit: DepositRuleSchema,
  depositStatus: QuoteDepositStatusSchema,
  /** The last issued revision; 0 until first sent (C-1). */
  issuedRevision: z.int(),
  /** Engagement, not status (C-4). */
  firstViewedAt: z.iso.datetime({ offset: true }).nullable(),
  lastViewedAt: z.iso.datetime({ offset: true }).nullable(),
  voidReason: z.string().nullable(),
  /** The active customer link, if any (QUO-003). The token itself is never returned again. */
  link: z
    .object({
      createdAt: z.iso.datetime({ offset: true }),
      lastUsedAt: z.iso.datetime({ offset: true }).nullable(),
    })
    .nullable(),
  /** Customer responses, newest first (QUO-004). */
  responses: z.array(QuoteResponseSchema),
  /**
   * PRD 5.2: whether this quote needs someone with "Approve quotes internally" before it is sent,
   * and whether its current version has that approval.
   */
  internalApproval: z.object({
    required: z.boolean(),
    /** The business's approval amount, or null when the step is off. */
    threshold: z.string().nullable(),
    approved: z.boolean(),
    approvedBy: Ref.nullable(),
    approvedAt: z.iso.datetime({ offset: true }).nullable(),
    requestedAt: z.iso.datetime({ offset: true }).nullable(),
  }),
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

/**
 * The customer-facing document (QUO-003). Sending freezes it as an issued revision; the
 * preview is built by the same code from the draft. It never contains internal notes or costs.
 */
export const QuoteDocumentSchema = z
  .object({
    /** Null for a preview of the draft. */
    revision: z.int().nullable(),
    number: z.string(),
    title: z.string(),
    currency: z.string(),
    locale: z.string(),
    /** The organization's date format when the revision was issued (CFG-001). */
    dateFormat: z.enum(DATE_FORMATS),
    issueDate: IsoDate,
    expiryDate: IsoDate,
    taxRate: z.string(),
    business: z.object({
      name: z.string(),
      address: PostalAddressSchema.nullable(),
      email: z.string().nullable(),
      phone: z.string().nullable(),
      taxRegistrationNumber: z.string().nullable(),
      footer: z.string().nullable(),
      /** Short-lived URL of the logo, if one was set when the revision was issued. */
      logoUrl: z.string().nullable(),
    }),
    customer: z.object({ name: z.string(), location: z.string() }),
    message: z.string(),
    terms: z.string(),
    lines: z.array(
      z.object({
        itemType: z.enum(CATALOG_ITEM_TYPES),
        name: z.string(),
        description: z.string(),
        unit: z.string(),
        quantity: z.string(),
        unitPrice: z.string(),
        taxTreatment: z.enum(TAX_TREATMENTS),
        /** Revisions issued before QUO-006 have no optional lines. */
        optional: z.boolean().default(false),
        lineTotal: z.string(),
      }),
    ),
    /** QUO-007: revisions issued before deposits have none. */
    deposit: DepositRuleSchema.default({ type: 'none' }),
    /** Without any optional lines. */
    totals: QuoteTotalsSchema,
  })
  .meta({ id: 'QuoteDocument' });

export const QuoteRevisionSummarySchema = z
  .object({
    revision: z.int(),
    issuedAt: z.iso.datetime({ offset: true }),
    issuedBy: Ref.nullable(),
    total: z.string(),
  })
  .meta({ id: 'QuoteRevisionSummary' });

const Recipient = z
  .union([z.email().max(254), z.literal('')])
  .nullable()
  .default(null)
  .transform((v) => (v ? v.toLowerCase() : null))
  .describe('Email the link here; null to only create the link to copy');

export const SendQuoteSchema = z
  .object({ version: z.int().min(1), email: Recipient })
  .meta({ id: 'SendQuote' });

export const QuoteVersionSchema = z
  .object({ version: z.int().min(1) })
  .meta({ id: 'QuoteVersion' });

export const ShareQuoteSchema = z.object({ email: Recipient }).meta({ id: 'ShareQuote' });

export const ReviseQuoteSchema = z.object({ version: z.int().min(1) }).meta({ id: 'ReviseQuote' });

export const QuoteSharedSchema = z
  .object({
    quote: QuoteSchema,
    /** Shown once; only a hash is stored. */
    customerUrl: z.string(),
    emailed: z.boolean(),
  })
  .meta({ id: 'QuoteShared' });

const PublicToken = z.string().min(20).max(100);

export const PublicQuoteLookupSchema = z
  .object({ token: PublicToken })
  .meta({ id: 'PublicQuoteLookup' });

export const PUBLIC_QUOTE_STATUSES = [
  'sent',
  'changes_requested',
  'approved',
  'declined',
  'expired',
  'converted',
  'being_revised',
] as const;

export const PublicQuoteSchema = z
  .object({
    document: QuoteDocumentSchema,
    status: z.enum(PUBLIC_QUOTE_STATUSES),
    /** Which answers the customer may give now. */
    allowedResponses: z.array(z.enum(['approve', 'request_changes', 'decline'])),
    /** The latest answer, if any. */
    response: QuoteResponseSchema.nullable(),
  })
  .meta({ id: 'PublicQuote' });

export const PublicQuoteResponseInputSchema = z
  .object({
    token: PublicToken,
    /** The revision the customer is looking at; a superseded revision is refused (QUO-004). */
    revision: z.int().min(1),
    action: z.enum(['approve', 'request_changes', 'decline']),
    name: z.string().trim().min(1, 'Enter your name').max(200),
    comment: z.string().trim().max(5000).default(''),
    /** Approvals: indexes into the revision's lines of the optional items chosen (QUO-006). */
    selectedOptions: z.array(z.int().min(0)).max(100).default([]),
  })
  .superRefine((v, ctx) => {
    if (v.action !== 'approve' && v.selectedOptions.length > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['selectedOptions'],
        message: 'Options are chosen only when approving',
      });
    }
    if (v.action === 'request_changes' && !v.comment) {
      ctx.addIssue({ code: 'custom', path: ['comment'], message: 'Tell us what to change' });
    }
  })
  .meta({ id: 'PublicQuoteResponseInput' });

export type DepositRule = z.infer<typeof DepositRuleSchema>;
export type QuoteDepositStatus = z.infer<typeof QuoteDepositStatusSchema>;
export type RecordQuoteDepositInput = z.infer<typeof RecordQuoteDepositSchema>;
export type Quote = z.infer<typeof QuoteSchema>;
export type QuoteDocument = z.infer<typeof QuoteDocumentSchema>;
export type QuoteRevisionSummary = z.infer<typeof QuoteRevisionSummarySchema>;
export type QuoteShared = z.infer<typeof QuoteSharedSchema>;
export type PublicQuote = z.infer<typeof PublicQuoteSchema>;
export type SendQuoteInput = z.output<typeof SendQuoteSchema>;
export type ShareQuoteInput = z.output<typeof ShareQuoteSchema>;
export type ReviseQuoteInput = z.output<typeof ReviseQuoteSchema>;
export type PublicQuoteResponseInput = z.output<typeof PublicQuoteResponseInputSchema>;
export type QuoteSummary = z.infer<typeof QuoteSummarySchema>;
export type QuoteLine = z.infer<typeof QuoteLineSchema>;
export type QuoteLineInput = z.output<typeof QuoteLineInputSchema>;
export type DocumentLine = z.infer<typeof DocumentLineSchema>;
export type DocumentLineInput = z.output<typeof DocumentLineInputSchema>;
export type CreateQuoteInput = z.output<typeof CreateQuoteSchema>;
export type UpdateQuoteInput = z.output<typeof UpdateQuoteSchema>;
export type VoidQuoteInput = z.output<typeof VoidQuoteSchema>;
export type QuoteListQuery = z.output<typeof QuoteListQuerySchema>;

const read = { kind: 'organization', permission: 'quote.read' } as const;
const send = { kind: 'organization', permission: 'quote.send' } as const;
const params = z.object({ quoteId: z.uuid() });
const revisionParams = z.object({ quoteId: z.uuid(), revision: z.coerce.number().int().min(1) });

const PdfSchema = z.string().meta({ format: 'binary' });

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
  recordDeposit: defineRoute({
    operationId: 'recordQuoteDeposit',
    method: 'post',
    path: '/quotes/{quoteId}/deposit',
    summary:
      'Record the deposit received for an approved quote (QUO-007); applied to the job invoice when it is issued',
    tags: ['Quotes'],
    access: { kind: 'organization', permission: 'payment.record' },
    request: { params, body: RecordQuoteDepositSchema },
    responses: { 200: QuoteSchema },
    errors: [404, 409],
  }),
  removeDeposit: defineRoute({
    operationId: 'removeQuoteDeposit',
    method: 'delete',
    path: '/quotes/{quoteId}/deposit',
    summary: 'Remove a deposit recorded by mistake, before it is applied to an invoice (QUO-007)',
    tags: ['Quotes'],
    access: { kind: 'organization', permission: 'payment.record' },
    request: { params },
    responses: { 200: QuoteSchema },
    errors: [404, 409],
  }),
  preview: defineRoute({
    operationId: 'previewQuote',
    method: 'get',
    path: '/quotes/{quoteId}/preview',
    summary:
      'The customer-facing document built from the current draft, exactly as sending would issue it',
    tags: ['Quotes'],
    access: read,
    request: { params },
    responses: { 200: QuoteDocumentSchema },
    errors: [404],
  }),
  send: defineRoute({
    operationId: 'sendQuote',
    method: 'post',
    path: '/quotes/{quoteId}/send',
    summary:
      'Issue the draft as the next immutable revision and create a customer link, optionally emailing it (QUO-003, C-1)',
    tags: ['Quotes'],
    access: send,
    request: { params, body: SendQuoteSchema },
    responses: { 200: QuoteSharedSchema },
    errors: [404, 409],
  }),
  approveInternally: defineRoute({
    operationId: 'approveQuoteInternally',
    method: 'post',
    path: '/quotes/{quoteId}/internal-approval',
    summary:
      'Approve the current version of a quote for sending (PRD 5.2); a later edit needs approval again',
    tags: ['Quotes'],
    access: { kind: 'organization', permission: 'quote.approve_internal' },
    request: { params, body: QuoteVersionSchema },
    responses: { 200: QuoteSchema },
    errors: [404, 409],
  }),
  requestInternalApproval: defineRoute({
    operationId: 'requestQuoteApproval',
    method: 'post',
    path: '/quotes/{quoteId}/internal-approval/request',
    summary: 'Ask the people who approve quotes to approve this one; they are emailed',
    tags: ['Quotes'],
    access: { kind: 'organization', permission: 'quote.create' },
    request: { params, body: QuoteVersionSchema },
    responses: { 200: QuoteSchema },
    errors: [404, 409],
  }),
  share: defineRoute({
    operationId: 'shareQuote',
    method: 'post',
    path: '/quotes/{quoteId}/share',
    summary: 'Replace the customer link of an issued quote, optionally emailing it',
    tags: ['Quotes'],
    access: send,
    request: { params, body: ShareQuoteSchema },
    responses: { 200: QuoteSharedSchema },
    errors: [404, 409],
  }),
  revokeLink: defineRoute({
    operationId: 'revokeQuoteLink',
    method: 'post',
    path: '/quotes/{quoteId}/link/revoke',
    summary: 'Turn off the customer link (QUO-003)',
    tags: ['Quotes'],
    access: send,
    request: { params },
    responses: { 200: QuoteSchema },
    errors: [404],
  }),
  revise: defineRoute({
    operationId: 'reviseQuote',
    method: 'post',
    path: '/quotes/{quoteId}/revise',
    summary:
      'Reopen a sent, changes-requested or expired quote as a draft for the next revision; issued revisions stay unchanged',
    tags: ['Quotes'],
    access: { kind: 'organization', permission: 'quote.create' },
    request: { params, body: ReviseQuoteSchema },
    responses: { 200: QuoteSchema },
    errors: [404, 409],
  }),
  listRevisions: defineRoute({
    operationId: 'listQuoteRevisions',
    method: 'get',
    path: '/quotes/{quoteId}/revisions',
    summary: 'Issued revisions, newest first',
    tags: ['Quotes'],
    access: read,
    request: { params },
    responses: { 200: z.object({ data: z.array(QuoteRevisionSummarySchema) }) },
    errors: [404],
  }),
  getRevision: defineRoute({
    operationId: 'getQuoteRevision',
    method: 'get',
    path: '/quotes/{quoteId}/revisions/{revision}',
    summary: 'The frozen customer-facing document of one issued revision',
    tags: ['Quotes'],
    access: read,
    request: { params: revisionParams },
    responses: { 200: QuoteDocumentSchema },
    errors: [404],
  }),
  publicView: defineRoute({
    operationId: 'viewPublicQuote',
    method: 'post',
    path: '/public/quotes/view',
    summary:
      'The customer page: the latest issued revision for a link token (sent in the body so it stays out of logs); records viewing (C-4)',
    tags: ['Public'],
    access: { kind: 'public' },
    request: { body: PublicQuoteLookupSchema },
    responses: { 200: PublicQuoteSchema },
    errors: [404],
  }),
  publicRespond: defineRoute({
    operationId: 'respondToPublicQuote',
    method: 'post',
    path: '/public/quotes/respond',
    summary:
      'Approve, request changes to or decline the revision on screen; a superseded revision is refused (QUO-004)',
    tags: ['Public'],
    access: { kind: 'public' },
    request: { body: PublicQuoteResponseInputSchema },
    responses: { 200: PublicQuoteSchema },
    errors: [404, 409],
  }),
  previewPdf: defineRoute({
    operationId: 'previewQuotePdf',
    method: 'get',
    path: '/quotes/{quoteId}/preview/pdf',
    summary: 'PDF of the draft preview (QUO-003)',
    tags: ['Quotes'],
    access: read,
    request: { params },
    produces: 'application/pdf',
    responses: { 200: PdfSchema },
    errors: [404],
  }),
  revisionPdf: defineRoute({
    operationId: 'getQuoteRevisionPdf',
    method: 'get',
    path: '/quotes/{quoteId}/revisions/{revision}/pdf',
    summary: 'PDF of an issued revision (QUO-003)',
    tags: ['Quotes'],
    access: read,
    request: { params: revisionParams },
    produces: 'application/pdf',
    responses: { 200: PdfSchema },
    errors: [404],
  }),
  publicPdf: defineRoute({
    operationId: 'getPublicQuotePdf',
    method: 'post',
    path: '/public/quotes/pdf',
    summary: 'PDF of the revision on the customer page; the token travels in the body',
    tags: ['Public'],
    access: { kind: 'public' },
    request: { body: PublicQuoteLookupSchema },
    produces: 'application/pdf',
    responses: { 200: PdfSchema },
    errors: [404],
  }),
} as const;
