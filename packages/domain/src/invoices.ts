/**
 * Invoices and payment records (FIN-001…005, PRD 7.4, ruling C-3).
 * - Only the lifecycle is stored: draft → issued → void. Payment status and "overdue" are
 *   derived from the total, the payments and the due date, so no contradictory state can be
 *   set by hand (FIN-004).
 * - An issued invoice is never edited; it is corrected by a void and a new invoice, or reduced by
 *   credit notes (FIN-007). What is owed is the total less the credit notes.
 * - Payments never take the paid amount above what is owed (FIN-005). A refund or reversal is a
 *   separate record against one payment and never more than it (FIN-007): the payment stays.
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
  /** FIN-007: credit notes cover the whole total. */
  'credited',
  'void',
] as const;
export type InvoiceDisplayStatus = (typeof INVOICE_DISPLAY_STATUSES)[number];

export const PAYMENT_METHODS = ['cash', 'check', 'bank_transfer', 'card', 'other'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export interface InvoiceFacts {
  lifecycle: InvoiceLifecycle;
  totalMinor: bigint;
  paidMinor: bigint;
  /** FIN-007: the sum of the invoice's credit notes. */
  creditedMinor?: bigint;
  /** ISO date. */
  dueDate: string;
  /** The organization's calendar date today, ISO. */
  today: string;
}

export function paymentStatus(totalMinor: bigint, paidMinor: bigint): InvoicePaymentStatus {
  if (paidMinor <= 0n) return totalMinor === 0n ? 'paid' : 'unpaid';
  return paidMinor >= totalMinor ? 'paid' : 'partially_paid';
}

/** FIN-007: what the customer owes in all, before payments. */
export function owedMinor(totalMinor: bigint, creditedMinor = 0n): bigint {
  const owed = totalMinor - creditedMinor;
  return owed > 0n ? owed : 0n;
}

export function balanceMinor(totalMinor: bigint, paidMinor: bigint): bigint {
  const balance = totalMinor - paidMinor;
  return balance > 0n ? balance : 0n;
}

/** Overdue: issued, not fully paid, and the due date has passed in the organization's zone. */
export function isOverdue(f: InvoiceFacts): boolean {
  return (
    f.lifecycle === 'issued' &&
    paymentStatus(owedMinor(f.totalMinor, f.creditedMinor), f.paidMinor) !== 'paid' &&
    f.dueDate < f.today
  );
}

export function invoiceDisplayStatus(f: InvoiceFacts): InvoiceDisplayStatus {
  if (f.lifecycle !== 'issued') return f.lifecycle;
  const credited = f.creditedMinor ?? 0n;
  if (credited > 0n && credited >= f.totalMinor) return 'credited';
  const payment = paymentStatus(owedMinor(f.totalMinor, credited), f.paidMinor);
  if (payment === 'paid') return 'paid';
  if (f.dueDate < f.today) return 'overdue';
  return payment === 'partially_paid' ? 'partially_paid' : 'issued';
}

export type PaymentCheck =
  | { ok: true }
  | { ok: false; code: 'invoice_not_issued' | 'amount_not_positive' | 'exceeds_balance' };

/**
 * FIN-003/005: a payment needs an issued invoice and must fit in the remaining balance. Pass what
 * is owed (`owedMinor`) as the total once credit notes exist.
 */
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

export type RefundCheck =
  { ok: true } | { ok: false; code: 'amount_not_positive' | 'exceeds_payment' };

/** FIN-007: a refund or reversal is never more than what is left of the payment. */
export function checkRefund(
  paymentMinor: bigint,
  refundedMinor: bigint,
  amountMinor: bigint,
): RefundCheck {
  if (amountMinor <= 0n) return { ok: false, code: 'amount_not_positive' };
  if (refundedMinor + amountMinor > paymentMinor) return { ok: false, code: 'exceeds_payment' };
  return { ok: true };
}

export type CreditCheck =
  | { ok: true }
  | { ok: false; code: 'invoice_not_issued' | 'amount_not_positive' | 'exceeds_balance' };

/**
 * FIN-007: a credit note reduces what is still unpaid on an issued invoice. When the customer
 * already paid, the payment is refunded first, so payments plus credits never pass the total.
 */
export function checkCredit(
  lifecycle: InvoiceLifecycle,
  totalMinor: bigint,
  creditedMinor: bigint,
  paidMinor: bigint,
  amountMinor: bigint,
): CreditCheck {
  if (lifecycle !== 'issued') return { ok: false, code: 'invoice_not_issued' };
  if (amountMinor <= 0n) return { ok: false, code: 'amount_not_positive' };
  if (amountMinor > balanceMinor(owedMinor(totalMinor, creditedMinor), paidMinor)) {
    return { ok: false, code: 'exceeds_balance' };
  }
  return { ok: true };
}

export type InvoiceAction = 'edit' | 'issue' | 'void' | 'record_payment' | 'credit';

/**
 * What the lifecycle allows. Voiding is refused once money was received or credited: reverse the
 * payments first (FIN-007); credit notes stay on the record.
 */
export function invoiceActions(
  lifecycle: InvoiceLifecycle,
  paidMinor: bigint,
  totalMinor: bigint,
  creditedMinor = 0n,
): InvoiceAction[] {
  switch (lifecycle) {
    case 'draft':
      return ['edit', 'issue', 'void'];
    case 'issued': {
      const open = balanceMinor(owedMinor(totalMinor, creditedMinor), paidMinor) > 0n;
      return [
        ...(open ? (['record_payment', 'credit'] as const) : []),
        ...(paidMinor === 0n && creditedMinor === 0n ? (['void'] as const) : []),
      ];
    }
    case 'void':
      return [];
  }
}
