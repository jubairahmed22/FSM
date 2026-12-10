/**
 * Invoices and payment records (FIN-001…005, PRD 7.4, ruling C-3).
 * - Only the lifecycle is stored: draft → issued → void. Payment status and "overdue" are
 *   derived from the total, the payments and the due date, so no contradictory state can be
 *   set by hand (FIN-004).
 * - An issued invoice is never edited; corrections are a void and a new invoice (credit notes
 *   are P1, FIN-007).
 * - Payments never take the paid amount above the total (FIN-005); overpayment and credit
 *   balances are P1.
 */
export const INVOICE_LIFECYCLE = ['draft', 'issued', 'void'] as const;
export type InvoiceLifecycle = (typeof INVOICE_LIFECYCLE)[number];

export const INVOICE_PAYMENT_STATUSES = ['unpaid', 'partially_paid', 'paid'] as const;
export type InvoicePaymentStatus = (typeof INVOICE_PAYMENT_STATUSES)[number];

/** The single label shown on lists and the invoice page. */
export const INVOICE_DISPLAY_STATUSES = [
  'draft',
  'issued',
  'partially_paid',
  'paid',
  'overdue',
  'void',
] as const;
export type InvoiceDisplayStatus = (typeof INVOICE_DISPLAY_STATUSES)[number];

export const PAYMENT_METHODS = ['cash', 'check', 'bank_transfer', 'card', 'other'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export interface InvoiceFacts {
  lifecycle: InvoiceLifecycle;
  totalMinor: bigint;
  paidMinor: bigint;
  /** ISO date. */
  dueDate: string;
  /** The organization's calendar date today, ISO. */
  today: string;
}

export function paymentStatus(totalMinor: bigint, paidMinor: bigint): InvoicePaymentStatus {
  if (paidMinor <= 0n) return totalMinor === 0n ? 'paid' : 'unpaid';
  return paidMinor >= totalMinor ? 'paid' : 'partially_paid';
}

export function balanceMinor(totalMinor: bigint, paidMinor: bigint): bigint {
  const balance = totalMinor - paidMinor;
  return balance > 0n ? balance : 0n;
}

/** Overdue: issued, not fully paid, and the due date has passed in the organization's zone. */
export function isOverdue(f: InvoiceFacts): boolean {
  return (
    f.lifecycle === 'issued' &&
    paymentStatus(f.totalMinor, f.paidMinor) !== 'paid' &&
    f.dueDate < f.today
  );
}

export function invoiceDisplayStatus(f: InvoiceFacts): InvoiceDisplayStatus {
  if (f.lifecycle !== 'issued') return f.lifecycle;
  const payment = paymentStatus(f.totalMinor, f.paidMinor);
  if (payment === 'paid') return 'paid';
  if (f.dueDate < f.today) return 'overdue';
  return payment === 'partially_paid' ? 'partially_paid' : 'issued';
}

export type PaymentCheck =
  | { ok: true }
  | { ok: false; code: 'invoice_not_issued' | 'amount_not_positive' | 'exceeds_balance' };

/** FIN-003/005: a payment needs an issued invoice and must fit in the remaining balance. */
export function checkPayment(
  lifecycle: InvoiceLifecycle,
  totalMinor: bigint,
  paidMinor: bigint,
  amountMinor: bigint,
): PaymentCheck {
  if (lifecycle !== 'issued') return { ok: false, code: 'invoice_not_issued' };
  if (amountMinor <= 0n) return { ok: false, code: 'amount_not_positive' };
  if (amountMinor > balanceMinor(totalMinor, paidMinor)) {
    return { ok: false, code: 'exceeds_balance' };
  }
  return { ok: true };
}

export type InvoiceAction = 'edit' | 'issue' | 'void' | 'record_payment';

/** What the lifecycle allows; voiding an invoice with payments is refused (reverse them, P1). */
export function invoiceActions(lifecycle: InvoiceLifecycle, paidMinor: bigint): InvoiceAction[] {
  switch (lifecycle) {
    case 'draft':
      return ['edit', 'issue', 'void'];
    case 'issued':
      return paidMinor > 0n ? ['record_payment'] : ['record_payment', 'void'];
    case 'void':
      return [];
  }
}
