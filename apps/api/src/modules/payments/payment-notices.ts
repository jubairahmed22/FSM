import {
  type PaymentMethod,
  balanceMinor,
  currencyMinorDigits,
  fromMinor,
  owedMinor,
} from '@fsm/domain';
import {
  type Transaction,
  and,
  customers,
  eq,
  organizations,
  queueNotification,
  staffWithPermission,
} from '@fsm/database';
import { organizationFormatter } from '../../common/display-format.js';

const METHOD_WORDS: Record<PaymentMethod | 'online', string> = {
  cash: 'Cash',
  check: 'Check',
  bank_transfer: 'Bank transfer',
  card: 'Card',
  other: 'Other',
  online: 'Paid online',
};

export interface PaymentNotice {
  organizationId: string;
  invoice: {
    id: string;
    number: string;
    title: string;
    customerId: string;
    currency: string;
    totalMinor: bigint;
    creditedMinor: bigint;
    /** What was paid before this payment. */
    paidMinor: bigint;
  };
  amountMinor: bigint;
  method: PaymentMethod | 'online';
  /** The organization's date the payment was received (YYYY-MM-DD). */
  receivedOn: string;
}

async function context(tx: Transaction, n: PaymentNotice) {
  const [org] = await tx
    .select({ name: organizations.displayName, locale: organizations.locale })
    .from(organizations)
    .where(eq(organizations.id, n.organizationId));
  const money = (minor: bigint) =>
    new Intl.NumberFormat(org!.locale, { style: 'currency', currency: n.invoice.currency }).format(
      Number(fromMinor(minor, currencyMinorDigits(n.invoice.currency))),
    );
  const remaining = balanceMinor(
    owedMinor(n.invoice.totalMinor, n.invoice.creditedMinor),
    n.invoice.paidMinor + n.amountMinor,
  );
  const format = await organizationFormatter(tx, n.organizationId);
  return {
    organizationDisplayName: org!.name,
    invoiceNumber: n.invoice.number,
    title: n.invoice.title,
    amount: money(n.amountMinor),
    method: METHOD_WORDS[n.method],
    receivedOn: format.day(n.receivedOn, 'long'),
    balance: money(remaining > 0n ? remaining : 0n),
    paidInFull: remaining <= 0n,
  };
}

/**
 * FIN-006: a receipt to the invoice's customer. A receipt answers a payment the customer made, so
 * like the invoice itself it is transactional and goes whatever their service-email setting.
 * Returns false when the customer has no email address on file.
 */
export async function queuePaymentReceipt(tx: Transaction, n: PaymentNotice): Promise<boolean> {
  const [customer] = await tx
    .select({ email: customers.email, name: customers.displayName })
    .from(customers)
    .where(
      and(eq(customers.organizationId, n.organizationId), eq(customers.id, n.invoice.customerId)),
    );
  if (!customer?.email) return false;
  await queueNotification(tx, {
    organizationId: n.organizationId,
    template: 'payment_receipt',
    eventType: 'payment.receipt_email_requested',
    aggregateType: 'invoice',
    aggregateId: n.invoice.id,
    recipient: { email: customer.email, customerId: n.invoice.customerId },
    entity: { type: 'invoice', id: n.invoice.id },
    payload: { ...(await context(tx, n)), customerName: customer.name },
  });
  return true;
}

/**
 * NOT-001: tells the office a customer paid online. Goes to everyone who records payments,
 * unless they turned "Online payments" off under My notifications.
 */
export async function queuePaymentReceivedAlert(
  tx: Transaction,
  n: PaymentNotice,
  publicUrl: string,
): Promise<void> {
  const staff = await staffWithPermission(tx, n.organizationId, 'payment.record');
  if (staff.length === 0) return;
  const [customer] = await tx
    .select({ name: customers.displayName })
    .from(customers)
    .where(
      and(eq(customers.organizationId, n.organizationId), eq(customers.id, n.invoice.customerId)),
    );
  const shared = await context(tx, n);
  const invoiceUrl = `${publicUrl.replace(/\/$/, '')}/app/invoices/${n.invoice.id}`;
  for (const person of staff) {
    await queueNotification(tx, {
      organizationId: n.organizationId,
      template: 'payment_received',
      category: 'payments',
      eventType: 'payment.received_email_requested',
      aggregateType: 'invoice',
      aggregateId: n.invoice.id,
      recipient: { email: person.email, userId: person.userId },
      entity: { type: 'invoice', id: n.invoice.id },
      inApp: {
        headline: `${customer?.name ? `${customer.name} paid` : 'Paid'} ${shared.amount} online on invoice ${n.invoice.number}.`,
        path: `/app/invoices/${n.invoice.id}`,
      },
      payload: {
        ...shared,
        recipientName: person.name,
        customerName: customer?.name ?? '',
        invoiceUrl,
      },
    });
  }
}
