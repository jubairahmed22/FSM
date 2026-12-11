import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  balanceMinor,
  checkPayment,
  invoiceActions,
  invoiceDisplayStatus,
  checkCredit,
  checkRefund,
  isOverdue,
  owedMinor,
  paymentStatus,
} from './invoices.js';

const base = {
  lifecycle: 'issued' as const,
  totalMinor: 10_000n,
  paidMinor: 0n,
  dueDate: '2026-05-10',
  today: '2026-05-01',
};

describe('[FIN-004] derived invoice status', () => {
  it('derives every label from the stored facts', () => {
    expect(invoiceDisplayStatus({ ...base, lifecycle: 'draft' })).toBe('draft');
    expect(invoiceDisplayStatus({ ...base, lifecycle: 'void' })).toBe('void');
    expect(invoiceDisplayStatus(base)).toBe('issued');
    expect(invoiceDisplayStatus({ ...base, paidMinor: 2_500n })).toBe('partially_paid');
    expect(invoiceDisplayStatus({ ...base, paidMinor: 10_000n })).toBe('paid');
    expect(invoiceDisplayStatus({ ...base, today: '2026-05-11' })).toBe('overdue');
    expect(invoiceDisplayStatus({ ...base, paidMinor: 1n, today: '2026-05-11' })).toBe('overdue');
    expect(invoiceDisplayStatus({ ...base, paidMinor: 10_000n, today: '2026-06-01' })).toBe('paid');
  });

  it('is due through the due date and overdue the day after', () => {
    expect(isOverdue({ ...base, today: '2026-05-10' })).toBe(false);
    expect(isOverdue({ ...base, today: '2026-05-11' })).toBe(true);
    expect(isOverdue({ ...base, lifecycle: 'draft', today: '2026-06-01' })).toBe(false);
  });

  it('treats a zero-total invoice as paid', () => {
    expect(paymentStatus(0n, 0n)).toBe('paid');
  });
});

describe('[FIN-003][FIN-005] payments', () => {
  it('refuses payments on drafts and void invoices, zero amounts and overpayment', () => {
    expect(checkPayment('draft', 100n, 0n, 10n)).toEqual({
      ok: false,
      code: 'invoice_not_issued',
    });
    expect(checkPayment('void', 100n, 0n, 10n)).toMatchObject({ ok: false });
    expect(checkPayment('issued', 100n, 0n, 0n)).toEqual({
      ok: false,
      code: 'amount_not_positive',
    });
    expect(checkPayment('issued', 100n, 60n, 41n)).toEqual({ ok: false, code: 'exceeds_balance' });
    expect(checkPayment('issued', 100n, 60n, 40n)).toEqual({ ok: true });
  });

  it('never lets accepted payments exceed the total (property)', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10n ** 12n }),
        fc.array(fc.bigInt({ min: -10n, max: 10n ** 12n }), { maxLength: 30 }),
        (total, attempts) => {
          let paid = 0n;
          for (const amount of attempts) {
            if (checkPayment('issued', total, paid, amount).ok) paid += amount;
          }
          return paid <= total && balanceMinor(total, paid) === total - paid;
        },
      ),
    );
  });

  it('allows voiding only before any payment', () => {
    expect(invoiceActions('issued', 0n, 100n)).toContain('void');
    expect(invoiceActions('issued', 1n, 100n)).not.toContain('void');
    expect(invoiceActions('void', 0n, 100n)).toEqual([]);
  });
});

describe('[FIN-007] credit notes, refunds and reversals', () => {
  it('derives status from what is owed after credit notes', () => {
    expect(owedMinor(10_000n, 2_500n)).toBe(7_500n);
    expect(invoiceDisplayStatus({ ...base, creditedMinor: 2_500n, paidMinor: 7_500n })).toBe(
      'paid',
    );
    expect(invoiceDisplayStatus({ ...base, creditedMinor: 2_500n, paidMinor: 1_000n })).toBe(
      'partially_paid',
    );
    expect(invoiceDisplayStatus({ ...base, creditedMinor: 10_000n })).toBe('credited');
    expect(
      isOverdue({ ...base, creditedMinor: 4_000n, paidMinor: 6_000n, today: '2026-06-01' }),
    ).toBe(false);
  });

  it('credits only what is still unpaid on an issued invoice', () => {
    expect(checkCredit('draft', 100n, 0n, 0n, 10n)).toEqual({
      ok: false,
      code: 'invoice_not_issued',
    });
    expect(checkCredit('issued', 100n, 0n, 0n, 0n)).toMatchObject({ ok: false });
    expect(checkCredit('issued', 100n, 20n, 60n, 21n)).toEqual({
      ok: false,
      code: 'exceeds_balance',
    });
    expect(checkCredit('issued', 100n, 20n, 60n, 20n)).toEqual({ ok: true });
  });

  it('never refunds more than the payment, across several refunds', () => {
    expect(checkRefund(100n, 0n, 0n)).toEqual({ ok: false, code: 'amount_not_positive' });
    expect(checkRefund(100n, 60n, 41n)).toEqual({ ok: false, code: 'exceeds_payment' });
    expect(checkRefund(100n, 60n, 40n)).toEqual({ ok: true });
  });

  it('offers payment and credit only while a balance is open, and void only untouched', () => {
    expect(invoiceActions('issued', 0n, 100n)).toEqual(['record_payment', 'credit', 'void']);
    expect(invoiceActions('issued', 60n, 100n, 40n)).toEqual([]);
    expect(invoiceActions('issued', 0n, 100n, 10n)).toEqual(['record_payment', 'credit']);
  });
});
