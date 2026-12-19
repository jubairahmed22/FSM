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
  uuid,
} from 'drizzle-orm/pg-core';
import { id, organizationId, timestamps } from './columns.js';
import { users } from './identity.js';
import { CATALOG_ITEM_TYPES, catalogItems, TAX_TREATMENTS } from './catalog.js';
import { customers, serviceLocations } from './crm.js';
import { jobs, jobVisits } from './jobs.js';
import { quotes } from './quotes.js';
import { branches, organizations } from './tenancy.js';

export const INVOICE_LIFECYCLE = ['draft', 'issued', 'void'] as const;
export const PAYMENT_METHODS = ['cash', 'check', 'bank_transfer', 'card', 'other'] as const;

/**
 * Invoices (FIN-001…005, ruling C-3). Only the lifecycle is stored; payment status and overdue
 * are derived. Lines and totals change only while `lifecycle = 'draft'` (a trigger enforces it).
 * Issuing freezes the customer-facing document in `document` (FIN-002). `paid_minor` is the sum
 * of the invoice's payments, kept in the same transaction, and can never exceed the total.
 */
export const invoices = pgTable(
  'invoices',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    branchId: uuid().notNull(),
    number: text().notNull(),
    customerId: uuid().notNull(),
    serviceLocationId: uuid().notNull(),
    jobId: uuid(),
    /** JOB-006: invoices for one visit of the job. */
    visitId: uuid(),
    /**
     * FIN-008: bills a share of the job's agreed value. The job's whole-job (final) invoice
     * deducts every progress invoice, so the job is billed once.
     */
    progress: boolean().notNull().default(false),
    title: text().notNull(),
    lifecycle: text({ enum: INVOICE_LIFECYCLE }).notNull().default('draft'),
    currency: text().notNull(),
    /** Set when issued. */
    issueDate: date(),
    dueDate: date().notNull(),
    taxRate: numeric({ precision: 7, scale: 4 }).notNull().default('0'),
    message: text().notNull().default(''),
    terms: text().notNull().default(''),
    /** Never shown to the customer (CUS-002). */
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
    paidMinor: bigint({ mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    /** FIN-007: the sum of the invoice's credit notes, kept by a trigger. */
    creditedMinor: bigint({ mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    /** The issued, customer-facing document (InvoiceDocument without payments). */
    document: jsonb().$type<Record<string, unknown>>(),
    issuedAt: timestamp({ withTimezone: true }),
    issuedByUserId: uuid().references(() => users.id),
    voidedAt: timestamp({ withTimezone: true }),
    voidReason: text(),
    firstViewedAt: timestamp({ withTimezone: true }),
    lastViewedAt: timestamp({ withTimezone: true }),
    createdByUserId: uuid().references(() => users.id),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('invoices_org_id_unique').on(t.organizationId, t.id),
    unique('invoices_org_number_unique').on(t.organizationId, t.number),
    foreignKey({
      name: 'invoices_branch_fk',
      columns: [t.organizationId, t.branchId],
      foreignColumns: [branches.organizationId, branches.id],
    }),
    foreignKey({
      name: 'invoices_customer_fk',
      columns: [t.organizationId, t.customerId],
      foreignColumns: [customers.organizationId, customers.id],
    }),
    foreignKey({
      name: 'invoices_location_fk',
      columns: [t.organizationId, t.serviceLocationId],
      foreignColumns: [serviceLocations.organizationId, serviceLocations.id],
    }),
    foreignKey({
      name: 'invoices_job_fk',
      columns: [t.organizationId, t.jobId],
      foreignColumns: [jobs.organizationId, jobs.id],
    }),
    foreignKey({
      name: 'invoices_visit_fk',
      columns: [t.organizationId, t.visitId],
      foreignColumns: [jobVisits.organizationId, jobVisits.id],
    }),
    index('invoices_org_lifecycle_idx').on(t.organizationId, t.lifecycle, t.id),
    index('invoices_org_customer_idx').on(t.organizationId, t.customerId),
    index('invoices_org_job_idx').on(t.organizationId, t.jobId),
    check('invoices_lifecycle_check', sql`${t.lifecycle} in ('draft', 'issued', 'void')`),
    check('invoices_title_check', sql`length(${t.title}) between 1 and 200`),
    check('invoices_currency_check', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check('invoices_tax_rate_check', sql`${t.taxRate} between 0 and 100`),
    check(
      'invoices_totals_check',
      sql`${t.subtotalMinor} >= 0 and ${t.discountMinor} >= 0 and ${t.taxMinor} >= 0 and ${t.totalMinor} = ${t.subtotalMinor} - ${t.discountMinor} + ${t.taxMinor}`,
    ),
    // FIN-005: no overpayment without a credit workflow (P1).
    check('invoices_paid_check', sql`${t.paidMinor} between 0 and ${t.totalMinor}`),
    check(
      'invoices_credited_check',
      sql`${t.creditedMinor} >= 0 and ${t.paidMinor} + ${t.creditedMinor} <= ${t.totalMinor}`,
    ),
    check('invoices_visit_needs_job_check', sql`${t.visitId} is null or ${t.jobId} is not null`),
    check(
      'invoices_progress_check',
      sql`not ${t.progress} or (${t.jobId} is not null and ${t.visitId} is null)`,
    ),
    check(
      'invoices_issued_check',
      sql`(${t.lifecycle} = 'draft') = (${t.issueDate} is null and ${t.document} is null) or ${t.lifecycle} = 'void'`,
    ),
    check('invoices_due_check', sql`${t.issueDate} is null or ${t.dueDate} >= ${t.issueDate}`),
    check(
      'invoices_void_check',
      sql`(${t.lifecycle} = 'void') = (${t.voidReason} is not null and ${t.voidedAt} is not null)`,
    ),
    check(
      'invoices_void_unpaid_check',
      sql`${t.lifecycle} <> 'void' or (${t.paidMinor} = 0 and ${t.creditedMinor} = 0)`,
    ),
  ],
);

/** Lines of a draft invoice; frozen with the invoice once issued. */
export const invoiceLineItems = pgTable(
  'invoice_line_items',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    invoiceId: uuid().notNull(),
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
    lineTotalMinor: bigint({ mode: 'bigint' }).notNull(),
    ...timestamps(),
  },
  (t) => [
    unique('invoice_line_items_position_unique').on(t.organizationId, t.invoiceId, t.position),
    foreignKey({
      name: 'invoice_line_items_invoice_fk',
      columns: [t.organizationId, t.invoiceId],
      foreignColumns: [invoices.organizationId, invoices.id],
    }),
    foreignKey({
      name: 'invoice_line_items_catalog_fk',
      columns: [t.organizationId, t.catalogItemId],
      foreignColumns: [catalogItems.organizationId, catalogItems.id],
    }),
    check(
      'invoice_line_items_type_check',
      sql`${t.itemType} in ('service', 'material', 'fee', 'discount')`,
    ),
    check('invoice_line_items_tax_check', sql`${t.taxTreatment} in ('taxable', 'exempt')`),
    check('invoice_line_items_name_check', sql`length(${t.name}) between 1 and 200`),
    check('invoice_line_items_quantity_check', sql`${t.quantity} > 0`),
    check('invoice_line_items_price_check', sql`${t.unitPrice} >= 0`),
    check('invoice_line_items_position_check', sql`${t.position} >= 0`),
  ],
);

/** Customer links (CUS-002): only a SHA-256 of the token is stored; revoked, never deleted. */
export const invoiceLinks = pgTable(
  'invoice_links',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    invoiceId: uuid().notNull(),
    tokenHash: text().notNull().unique('invoice_links_token_hash_unique'),
    createdByUserId: uuid().references(() => users.id),
    revokedAt: timestamp({ withTimezone: true }),
    lastUsedAt: timestamp({ withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    unique('invoice_links_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'invoice_links_invoice_fk',
      columns: [t.organizationId, t.invoiceId],
      foreignColumns: [invoices.organizationId, invoices.id],
    }),
    index('invoice_links_invoice_idx').on(t.organizationId, t.invoiceId),
    check('invoice_links_token_hash_check', sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
  ],
);

/** Mirrors ONLINE_PAYMENT_STATUSES / PAYMENT_PROVIDERS in @fsm/domain (checked by an API test). */
export const ONLINE_PAYMENT_STATUSES = [
  'pending',
  'succeeded',
  'failed',
  'cancelled',
  'expired',
] as const;
export const PAYMENT_PROVIDERS = ['sandbox', 'stripe'] as const;
export const PAYMENT_ACCOUNT_STATUSES = ['onboarding', 'ready', 'restricted'] as const;

/**
 * D-4: the business's own account at the payment provider (a Stripe connected account), which
 * customers' payments go to. One per organization; `external_account_id` is the provider's id.
 * `status` is Stripe's answer the last time it was asked (`checked_at`).
 */
export const paymentAccounts = pgTable(
  'payment_accounts',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    provider: text({ enum: PAYMENT_PROVIDERS }).notNull(),
    externalAccountId: text().notNull(),
    status: text({ enum: PAYMENT_ACCOUNT_STATUSES }).notNull().default('onboarding'),
    /** What Stripe still needs, in a sentence, for the office. */
    detail: text().notNull().default(''),
    checkedAt: timestamp({ withTimezone: true }),
    createdByUserId: uuid().references(() => users.id),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('payment_accounts_org_unique').on(t.organizationId),
    unique('payment_accounts_external_unique').on(t.provider, t.externalAccountId),
    check('payment_accounts_provider_check', sql`${t.provider} in ('stripe')`),
    check(
      'payment_accounts_status_check',
      sql`${t.status} in ('onboarding', 'ready', 'restricted')`,
    ),
    check('payment_accounts_external_check', sql`length(${t.externalAccountId}) between 1 and 200`),
  ],
);

/**
 * FIN-006 / CUS-003: one attempt by a customer to pay an invoice through the payment provider.
 * Created `pending` when the customer is sent to the provider; only a verified provider event or
 * the provider's answer to a status query moves it on. When it succeeds, what the invoice still
 * owes is recorded as a payment linked to it (payments.online_payment_id); anything more stays
 * unallocated here for the office to refund. `provider_reference` is unique per provider, which
 * is how provider events find their attempt.
 */
export const onlinePayments = pgTable(
  'online_payments',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    invoiceId: uuid().notNull(),
    provider: text({ enum: PAYMENT_PROVIDERS }).notNull(),
    providerReference: text().notNull(),
    /** D-4: the business's provider account the checkout was opened on (Stripe connected account). */
    providerAccount: text(),
    amountMinor: bigint({ mode: 'bigint' }).notNull(),
    currency: text().notNull(),
    status: text({ enum: ONLINE_PAYMENT_STATUSES }).notNull().default('pending'),
    /** What was applied to the invoice when it succeeded. */
    allocatedMinor: bigint({ mode: 'bigint' })
      .notNull()
      .default(sql`0`),
    /** Where the provider takes the customer to pay. */
    checkoutUrl: text().notNull(),
    /** Provider's reason for a failure, shown to the office only. */
    failureReason: text().notNull().default(''),
    /** Last time the provider was asked for the status (rate-limits reconciliation). */
    checkedAt: timestamp({ withTimezone: true }),
    completedAt: timestamp({ withTimezone: true }),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('online_payments_org_id_unique').on(t.organizationId, t.id),
    unique('online_payments_provider_reference_unique').on(t.provider, t.providerReference),
    foreignKey({
      name: 'online_payments_invoice_fk',
      columns: [t.organizationId, t.invoiceId],
      foreignColumns: [invoices.organizationId, invoices.id],
    }),
    index('online_payments_invoice_idx').on(t.organizationId, t.invoiceId),
    check('online_payments_amount_check', sql`${t.amountMinor} > 0`),
    check(
      'online_payments_allocated_check',
      sql`${t.allocatedMinor} >= 0 and ${t.allocatedMinor} <= ${t.amountMinor}`,
    ),
    check('online_payments_currency_check', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check(
      'online_payments_status_check',
      sql`${t.status} in ('pending', 'succeeded', 'failed', 'cancelled', 'expired')`,
    ),
    check('online_payments_provider_check', sql`${t.provider} in ('sandbox', 'stripe')`),
    check('online_payments_reference_check', sql`length(${t.providerReference}) between 1 and 200`),
    check(
      'online_payments_completed_check',
      sql`(${t.status} = 'pending') = (${t.completedAt} is null)`,
    ),
  ],
);

/**
 * FIN-006: every verified provider event, once. The unique (provider, provider_event_id) is what
 * makes a redelivered webhook do nothing (PRD 9.4); only events that match an attempt are kept.
 */
export const paymentProviderEvents = pgTable(
  'payment_provider_events',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    provider: text({ enum: PAYMENT_PROVIDERS }).notNull(),
    providerEventId: text().notNull(),
    eventType: text().notNull(),
    onlinePaymentId: uuid().notNull(),
    /** What the event reported, e.g. "succeeded". */
    reportedStatus: text({ enum: ONLINE_PAYMENT_STATUSES }).notNull(),
    /** Whether it changed the attempt (`applied`) or arrived after a later state (`ignored`). */
    outcome: text({ enum: ['applied', 'ignored'] }).notNull(),
    receivedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('payment_provider_events_event_unique').on(t.provider, t.providerEventId),
    foreignKey({
      name: 'payment_provider_events_payment_fk',
      columns: [t.organizationId, t.onlinePaymentId],
      foreignColumns: [onlinePayments.organizationId, onlinePayments.id],
    }),
    index('payment_provider_events_payment_idx').on(t.organizationId, t.onlinePaymentId),
    check('payment_provider_events_id_check', sql`length(${t.providerEventId}) between 1 and 200`),
    check('payment_provider_events_outcome_check', sql`${t.outcome} in ('applied', 'ignored')`),
  ],
);

/**
 * Manual payment records (FIN-003). Append-only: a mistake is corrected by a reversal (P1,
 * FIN-007), never by editing or deleting. `idempotency_key` makes a retried submit harmless.
 */
export const payments = pgTable(
  'payments',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    invoiceId: uuid().notNull(),
    amountMinor: bigint({ mode: 'bigint' }).notNull(),
    currency: text().notNull(),
    method: text({ enum: PAYMENT_METHODS }).notNull(),
    receivedOn: date().notNull(),
    reference: text().notNull().default(''),
    notes: text().notNull().default(''),
    idempotencyKey: uuid().notNull(),
    recordedByUserId: uuid().references(() => users.id),
    /** FIN-006: set when the payment came from a successful online payment. */
    onlinePaymentId: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('payments_idempotency_unique').on(t.organizationId, t.idempotencyKey),
    unique('payments_online_payment_unique').on(t.onlinePaymentId),
    foreignKey({
      name: 'payments_online_payment_fk',
      columns: [t.organizationId, t.onlinePaymentId],
      foreignColumns: [onlinePayments.organizationId, onlinePayments.id],
    }),
    unique('payments_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'payments_invoice_fk',
      columns: [t.organizationId, t.invoiceId],
      foreignColumns: [invoices.organizationId, invoices.id],
    }),
    index('payments_invoice_idx').on(t.organizationId, t.invoiceId),
    check('payments_amount_check', sql`${t.amountMinor} > 0`),
    check('payments_currency_check', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check(
      'payments_method_check',
      sql`${t.method} in ('cash', 'check', 'bank_transfer', 'card', 'other')`,
    ),
    check('payments_reference_check', sql`length(${t.reference}) <= 200`),
    check('payments_notes_check', sql`length(${t.notes}) <= 2000`),
  ],
);

/**
 * QUO-007: the deposit received against an approved quote, recorded by hand (no payment capture
 * is assumed). At most one per quote. When the job's whole-job invoice is issued the deposit is
 * applied to it as a payment, so the agreed value is billed once (FIN-008 for deposits).
 */
export const quoteDeposits = pgTable(
  'quote_deposits',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    quoteId: uuid().notNull(),
    amountMinor: bigint({ mode: 'bigint' }).notNull(),
    currency: text().notNull(),
    method: text({ enum: PAYMENT_METHODS }).notNull(),
    receivedOn: date().notNull(),
    reference: text().notNull().default(''),
    recordedByUserId: uuid().references(() => users.id),
    /** Set when the deposit is applied to an issued invoice as a payment. */
    appliedInvoiceId: uuid(),
    appliedPaymentId: uuid(),
    appliedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('quote_deposits_quote_unique').on(t.organizationId, t.quoteId),
    foreignKey({
      name: 'quote_deposits_quote_fk',
      columns: [t.organizationId, t.quoteId],
      foreignColumns: [quotes.organizationId, quotes.id],
    }),
    foreignKey({
      name: 'quote_deposits_invoice_fk',
      columns: [t.organizationId, t.appliedInvoiceId],
      foreignColumns: [invoices.organizationId, invoices.id],
    }),
    foreignKey({
      name: 'quote_deposits_payment_fk',
      columns: [t.appliedPaymentId],
      foreignColumns: [payments.id],
    }),
    check('quote_deposits_amount_check', sql`${t.amountMinor} > 0`),
    check('quote_deposits_currency_check', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check(
      'quote_deposits_method_check',
      sql`${t.method} in ('cash', 'check', 'bank_transfer', 'card', 'other')`,
    ),
    check('quote_deposits_reference_check', sql`length(${t.reference}) <= 200`),
    check(
      'quote_deposits_applied_check',
      sql`(${t.appliedInvoiceId} is null) = (${t.appliedPaymentId} is null) and (${t.appliedInvoiceId} is null) = (${t.appliedAt} is null)`,
    ),
  ],
);

export const PAYMENT_REFUND_KINDS = ['refund', 'reversal'] as const;

/**
 * FIN-007: money given back on a payment (`refund`), or a payment taken back because it was
 * recorded in error or did not clear (`reversal`). Append-only; the payment itself is never
 * changed. A trigger lowers the invoice's paid amount and keeps the refunds of one payment
 * within its amount.
 */
export const paymentRefunds = pgTable(
  'payment_refunds',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    paymentId: uuid().notNull(),
    invoiceId: uuid().notNull(),
    kind: text({ enum: PAYMENT_REFUND_KINDS }).notNull(),
    amountMinor: bigint({ mode: 'bigint' }).notNull(),
    currency: text().notNull(),
    /** How the money went back; none for a reversal. */
    method: text({ enum: PAYMENT_METHODS }),
    refundedOn: date().notNull(),
    reason: text().notNull(),
    reference: text().notNull().default(''),
    idempotencyKey: uuid().notNull(),
    recordedByUserId: uuid().references(() => users.id),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('payment_refunds_idempotency_unique').on(t.organizationId, t.idempotencyKey),
    foreignKey({
      name: 'payment_refunds_payment_fk',
      columns: [t.organizationId, t.paymentId],
      foreignColumns: [payments.organizationId, payments.id],
    }),
    foreignKey({
      name: 'payment_refunds_invoice_fk',
      columns: [t.organizationId, t.invoiceId],
      foreignColumns: [invoices.organizationId, invoices.id],
    }),
    index('payment_refunds_invoice_idx').on(t.organizationId, t.invoiceId),
    check('payment_refunds_kind_check', sql`${t.kind} in ('refund', 'reversal')`),
    check('payment_refunds_amount_check', sql`${t.amountMinor} > 0`),
    check('payment_refunds_currency_check', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check(
      'payment_refunds_method_check',
      sql`(${t.kind} = 'refund') = (${t.method} is not null) and (${t.method} is null or ${t.method} in ('cash', 'check', 'bank_transfer', 'card', 'other'))`,
    ),
    check('payment_refunds_reason_check', sql`length(${t.reason}) between 1 and 2000`),
    check('payment_refunds_reference_check', sql`length(${t.reference}) <= 200`),
  ],
);

export const REFUND_REQUEST_STATUSES = [
  'awaiting_approval',
  'rejected',
  'processing',
  'succeeded',
  'failed',
] as const;
export const REFUND_CHANNELS = ['manual', 'provider'] as const;

/**
 * FIN-007 with D-4: a refund that is not settled the moment it is recorded, either because a
 * second person must approve it (the business's approval amount) or because the money goes back
 * through the payment provider. Open requests hold their amount so a payment cannot be refunded
 * twice; only a confirmed request becomes a `payment_refunds` row (which lowers the paid amount).
 * Never deleted: a rejected or failed request stays as the record of what was tried.
 */
export const refundRequests = pgTable(
  'refund_requests',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    invoiceId: uuid().notNull(),
    paymentId: uuid().notNull(),
    kind: text({ enum: PAYMENT_REFUND_KINDS }).notNull(),
    amountMinor: bigint({ mode: 'bigint' }).notNull(),
    currency: text().notNull(),
    /** How the money goes back; for `provider`, the payment's own method. None for a reversal. */
    method: text({ enum: PAYMENT_METHODS }),
    /** The date asked for; a provider refund is dated the day the provider confirms it. */
    refundedOn: date().notNull(),
    reason: text().notNull(),
    reference: text().notNull().default(''),
    idempotencyKey: uuid().notNull(),
    /** `provider`: refunded through the provider to where the money came from. */
    channel: text({ enum: REFUND_CHANNELS }).notNull(),
    status: text({ enum: REFUND_REQUEST_STATUSES }).notNull(),
    provider: text({ enum: PAYMENT_PROVIDERS }),
    providerAccount: text(),
    /** The provider's id for the refund, once it made one. */
    providerRefundId: text(),
    /** Why the provider refused or the refund failed, in words for the office. */
    failureReason: text().notNull().default(''),
    requestedByUserId: uuid().references(() => users.id),
    decidedByUserId: uuid().references(() => users.id),
    decidedAt: timestamp({ withTimezone: true }),
    decisionNote: text().notNull().default(''),
    /** The refund this request became, once confirmed. */
    paymentRefundId: uuid().references(() => paymentRefunds.id),
    /** The payment that put the money back when a confirmed refund was later returned. */
    returnPaymentId: uuid().references(() => payments.id),
    completedAt: timestamp({ withTimezone: true }),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('refund_requests_org_id_unique').on(t.organizationId, t.id),
    unique('refund_requests_idempotency_unique').on(t.organizationId, t.idempotencyKey),
    unique('refund_requests_provider_refund_unique').on(t.provider, t.providerRefundId),
    foreignKey({
      name: 'refund_requests_payment_fk',
      columns: [t.organizationId, t.paymentId],
      foreignColumns: [payments.organizationId, payments.id],
    }),
    foreignKey({
      name: 'refund_requests_invoice_fk',
      columns: [t.organizationId, t.invoiceId],
      foreignColumns: [invoices.organizationId, invoices.id],
    }),
    index('refund_requests_invoice_idx').on(t.organizationId, t.invoiceId),
    index('refund_requests_open_idx')
      .on(t.organizationId, t.status)
      .where(sql`${t.status} in ('awaiting_approval', 'processing')`),
    check('refund_requests_kind_check', sql`${t.kind} in ('refund', 'reversal')`),
    check('refund_requests_amount_check', sql`${t.amountMinor} > 0`),
    check('refund_requests_currency_check', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check(
      'refund_requests_method_check',
      sql`(${t.kind} = 'refund') = (${t.method} is not null) and (${t.method} is null or ${t.method} in ('cash', 'check', 'bank_transfer', 'card', 'other'))`,
    ),
    check('refund_requests_channel_check', sql`${t.channel} in ('manual', 'provider')`),
    check(
      'refund_requests_status_check',
      sql`${t.status} in ('awaiting_approval', 'rejected', 'processing', 'succeeded', 'failed')`,
    ),
    check(
      'refund_requests_provider_check',
      sql`(${t.channel} = 'provider') = (${t.provider} is not null) and (${t.channel} = 'manual' or ${t.kind} = 'refund')`,
    ),
    check('refund_requests_reason_check', sql`length(${t.reason}) between 1 and 2000`),
    check('refund_requests_reference_check', sql`length(${t.reference}) <= 200`),
    check('refund_requests_failure_check', sql`length(${t.failureReason}) <= 500`),
    check('refund_requests_note_check', sql`length(${t.decisionNote}) <= 2000`),
  ],
);

/**
 * FIN-007: a credit note reduces what is owed on an issued invoice without changing the invoice.
 * Numbered per invoice (`INV-0004-C1`). Append-only; a trigger raises the invoice's credited
 * amount, and `invoices_credited_check` keeps payments plus credits within the total.
 */
export const creditNotes = pgTable(
  'credit_notes',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    invoiceId: uuid().notNull(),
    sequence: integer().notNull(),
    number: text().notNull(),
    amountMinor: bigint({ mode: 'bigint' }).notNull(),
    currency: text().notNull(),
    issuedOn: date().notNull(),
    /** Shown to the customer. */
    reason: text().notNull(),
    idempotencyKey: uuid().notNull(),
    createdByUserId: uuid().references(() => users.id),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('credit_notes_idempotency_unique').on(t.organizationId, t.idempotencyKey),
    unique('credit_notes_invoice_sequence_unique').on(t.organizationId, t.invoiceId, t.sequence),
    unique('credit_notes_number_unique').on(t.organizationId, t.number),
    foreignKey({
      name: 'credit_notes_invoice_fk',
      columns: [t.organizationId, t.invoiceId],
      foreignColumns: [invoices.organizationId, invoices.id],
    }),
    check('credit_notes_amount_check', sql`${t.amountMinor} > 0`),
    check('credit_notes_sequence_check', sql`${t.sequence} >= 1`),
    check('credit_notes_currency_check', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check('credit_notes_reason_check', sql`length(${t.reason}) between 1 and 2000`),
  ],
);
