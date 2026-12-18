import { z } from 'zod';
import { INVOICE_DISPLAY_STATUSES, ONLINE_PAYMENT_STATUSES, PAYMENT_PROVIDERS } from '@fsm/domain';
import { defineRoute } from './route.js';

const Instant = z.iso.datetime({ offset: true });
const PublicToken = z.string().min(20).max(100);
const ProviderReference = z.string().min(1).max(200);

/** FIN-006: one attempt to pay an invoice online, as the office sees it. */
export const OnlinePaymentSchema = z
  .object({
    id: z.uuid(),
    provider: z.enum(PAYMENT_PROVIDERS),
    providerReference: z.string(),
    amount: z.string(),
    currency: z.string(),
    status: z.enum(ONLINE_PAYMENT_STATUSES),
    /** What was applied to the invoice; the rest of a success is unallocated (refund it). */
    allocated: z.string(),
    unallocated: z.string(),
    allocation: z.enum(['unallocated', 'partially_allocated', 'allocated']).nullable(),
    failureReason: z.string(),
    createdAt: Instant,
    completedAt: Instant.nullable(),
    checkedAt: Instant.nullable(),
  })
  .meta({ id: 'OnlinePayment' });

export const OnlinePaymentListSchema = z
  .object({ items: z.array(OnlinePaymentSchema) })
  .meta({ id: 'OnlinePaymentList' });

export const StartInvoicePaymentSchema = z
  .object({ token: PublicToken })
  .meta({ id: 'StartInvoicePayment' });

export const StartedInvoicePaymentSchema = z
  .object({
    paymentId: z.uuid(),
    /** The provider's page; the customer pays there, not in this app. */
    checkoutUrl: z.string(),
  })
  .meta({ id: 'StartedInvoicePayment' });

export const InvoicePaymentStatusQuerySchema = z
  .object({ token: PublicToken, paymentId: z.uuid() })
  .meta({ id: 'InvoicePaymentStatusQuery' });

/**
 * CUS-003: what the customer's page shows after returning from the provider. The status comes
 * from a verified provider event or from asking the provider, never from the return itself.
 */
export const InvoicePaymentStatusSchema = z
  .object({
    status: z.enum(ONLINE_PAYMENT_STATUSES),
    amount: z.string(),
    currency: z.string(),
    invoiceStatus: z.enum(INVOICE_DISPLAY_STATUSES),
    balance: z.string(),
  })
  .meta({ id: 'InvoicePaymentStatus' });

export const ProviderEventReceivedSchema = z
  .object({ received: z.literal(true) })
  .meta({ id: 'ProviderEventReceived' });

export const SandboxCheckoutLookupSchema = z
  .object({ reference: ProviderReference })
  .meta({ id: 'SandboxCheckoutLookup' });

export const SandboxCheckoutSchema = z
  .object({
    reference: z.string(),
    amount: z.string(),
    currency: z.string(),
    description: z.string(),
    status: z.enum(ONLINE_PAYMENT_STATUSES),
  })
  .meta({ id: 'SandboxCheckout' });

export const CompleteSandboxCheckoutSchema = z
  .object({
    reference: ProviderReference,
    outcome: z.enum(['succeeded', 'failed', 'cancelled']),
    /**
     * Send the provider event to the webhook. `false` simulates a lost webhook: the attempt then
     * only moves when the app asks the provider (reconciliation).
     */
    notify: z.boolean().default(true),
  })
  .meta({ id: 'CompleteSandboxCheckout' });

export const CompletedSandboxCheckoutSchema = z
  .object({ returnUrl: z.string() })
  .meta({ id: 'CompletedSandboxCheckout' });

const paymentRead = { kind: 'organization', permission: 'payment.read' } as const;

export const onlinePaymentRoutes = {
  list: defineRoute({
    operationId: 'listInvoiceOnlinePayments',
    method: 'get',
    path: '/invoices/{invoiceId}/online-payments',
    summary: 'Online payment attempts on an invoice, newest first (FIN-006)',
    tags: ['Invoices'],
    access: paymentRead,
    request: { params: z.object({ invoiceId: z.uuid() }) },
    responses: { 200: OnlinePaymentListSchema },
    errors: [404],
  }),
  check: defineRoute({
    operationId: 'checkInvoiceOnlinePayment',
    method: 'post',
    path: '/invoices/{invoiceId}/online-payments/{paymentId}/check',
    summary: 'Ask the provider for the status of a waiting attempt and apply its answer (FIN-006)',
    tags: ['Invoices'],
    access: { kind: 'organization', permission: 'payment.record' },
    request: { params: z.object({ invoiceId: z.uuid(), paymentId: z.uuid() }) },
    responses: { 200: OnlinePaymentSchema },
    errors: [404, 503],
  }),
  start: defineRoute({
    operationId: 'startPublicInvoicePayment',
    method: 'post',
    path: '/public/invoices/pay',
    summary: 'Start paying the balance online; returns the provider page to send the customer to',
    tags: ['Public'],
    access: { kind: 'public' },
    request: { body: StartInvoicePaymentSchema },
    responses: { 201: StartedInvoicePaymentSchema },
    errors: [404, 409, 503],
  }),
  status: defineRoute({
    operationId: 'getPublicInvoicePaymentStatus',
    method: 'post',
    path: '/public/invoices/payment-status',
    summary:
      'Status of an online payment, confirmed with the provider when still waiting (CUS-003)',
    tags: ['Public'],
    access: { kind: 'public' },
    request: { body: InvoicePaymentStatusQuerySchema },
    responses: { 200: InvoicePaymentStatusSchema },
    errors: [404],
  }),
  providerEvent: defineRoute({
    operationId: 'receivePaymentProviderEvent',
    method: 'post',
    path: '/webhooks/provider/{provider}',
    summary:
      'Payment provider webhook: signature-verified, deduplicated on the provider event id (FIN-006)',
    tags: ['Public'],
    access: { kind: 'public' },
    request: { params: z.object({ provider: z.string().max(40) }) },
    responses: { 200: ProviderEventReceivedSchema },
    errors: [400, 404],
  }),
  sandboxCheckout: defineRoute({
    operationId: 'viewSandboxCheckout',
    method: 'post',
    path: '/sandbox-payments/view',
    summary: 'The simulated provider page (development and tests only)',
    tags: ['Public'],
    access: { kind: 'public' },
    request: { body: SandboxCheckoutLookupSchema },
    responses: { 200: SandboxCheckoutSchema },
    errors: [404],
  }),
  sandboxComplete: defineRoute({
    operationId: 'completeSandboxCheckout',
    method: 'post',
    path: '/sandbox-payments/complete',
    summary: 'Pay, decline or cancel on the simulated provider page (development and tests only)',
    tags: ['Public'],
    access: { kind: 'public' },
    request: { body: CompleteSandboxCheckoutSchema },
    responses: { 200: CompletedSandboxCheckoutSchema },
    errors: [404, 409],
  }),
} as const;

export type OnlinePayment = z.infer<typeof OnlinePaymentSchema>;
export type StartedInvoicePayment = z.infer<typeof StartedInvoicePaymentSchema>;
export type InvoicePaymentStatus = z.infer<typeof InvoicePaymentStatusSchema>;
export type SandboxCheckout = z.infer<typeof SandboxCheckoutSchema>;
export type CompleteSandboxCheckoutInput = z.output<typeof CompleteSandboxCheckoutSchema>;
