'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { Invoice } from '@fsm/contracts';
import { PAYMENT_METHODS } from '@fsm/domain';
import { useFeedback } from '@/components/feedback';
import { FormAlert } from '@/components/form';
import { formatMoney, primaryButton, secondaryButton } from '@/components/ui';
import { fieldErrors, sendJson } from '@/lib/client-api';
import { PAYMENT_METHOD_LABELS } from '../status';
import { dialogClass, inputClass, useModal } from './invoice-actions';

type Payment = Invoice['payments'][number];

/**
 * FIN-007: give money back on a payment (refund), or take back a payment that was recorded in
 * error or did not clear (reversal). The payment itself stays on the record.
 */
export function RefundPayment({
  organizationId,
  locale,
  today,
  invoice,
  payment,
  receivedOnText,
}: {
  organizationId: string;
  locale: string;
  today: string;
  invoice: Invoice;
  payment: Payment;
  /** The received date in the organization's date format. */
  receivedOnText: string;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [open, setOpen] = useState(false);
  if (/^0(\.0+)?$/.test(payment.refundable)) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`${secondaryButton} h-8 px-2 text-label`}
        aria-label={`Refund or reverse the ${formatMoney(payment.amount, invoice.currency, locale)} payment`}
      >
        Refund
      </button>
      {open ? (
        <RefundDialog
          organizationId={organizationId}
          locale={locale}
          today={today}
          invoice={invoice}
          payment={payment}
          receivedOnText={receivedOnText}
          onClose={() => setOpen(false)}
          onDone={(kind) => {
            setOpen(false);
            toast(kind === 'refund' ? 'Refund recorded.' : 'Payment reversed.');
            router.refresh();
          }}
        />
      ) : null}
    </>
  );
}

function RefundDialog({
  organizationId,
  locale,
  today,
  invoice,
  payment,
  receivedOnText,
  onClose,
  onDone,
}: {
  organizationId: string;
  locale: string;
  today: string;
  invoice: Invoice;
  payment: Payment;
  receivedOnText: string;
  onClose: () => void;
  onDone: (kind: 'refund' | 'reversal') => void;
}) {
  const ref = useModal();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [kind, setKind] = useState<'refund' | 'reversal'>('refund');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const money = (amount: string) => formatMoney(amount, invoice.currency, locale);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const text = (k: string) => String(data.get(k) ?? '').trim();
    setPending(true);
    setErrors({});
    setAlert(null);
    const result = await sendJson<Invoice>(
      `/api/v1/invoices/${invoice.id}/payments/${payment.id}/refunds`,
      {
        kind,
        ...(kind === 'refund' ? { method: text('method') } : {}),
        amount: text('amount'),
        refundedOn: text('refundedOn'),
        reason: text('reason'),
        reference: text('reference'),
        idempotencyKey,
      },
      { organizationId },
    );
    setPending(false);
    if (result.ok) onDone(kind);
    else if (result.status === 422) setErrors(fieldErrors(result.problem));
    else setAlert(result.problem.detail ?? 'Nothing was recorded. Try again.');
  }

  const err = (k: string) =>
    errors[k] ? (
      <span id={`refund-${k}-error`} className="text-caption font-normal text-danger">
        {errors[k]}
      </span>
    ) : null;
  const described = (k: string) => (errors[k] ? `refund-${k}-error` : undefined);
  return (
    <dialog
      ref={ref}
      aria-labelledby="refund-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className={dialogClass}
    >
      <form onSubmit={submit} className="grid gap-3" noValidate>
        <h2 id="refund-title" className="text-title-sm font-semibold">
          Refund or reverse a payment
        </h2>
        <p className="text-label text-secondary">
          {money(payment.amount)} received on {receivedOnText}; up to{' '}
          <span className="font-semibold tabular-nums text-primary">
            {money(payment.refundable)}
          </span>{' '}
          can still be taken back. The payment stays on the record, and this cannot be undone.
        </p>
        {alert ? <FormAlert>{alert}</FormAlert> : null}
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-label font-medium">What happened?</legend>
          <label className="flex items-center gap-2 text-body">
            <input
              type="radio"
              name="kind"
              checked={kind === 'refund'}
              onChange={() => setKind('refund')}
            />
            We gave money back to the customer
          </label>
          <label className="flex items-center gap-2 text-body">
            <input
              type="radio"
              name="kind"
              checked={kind === 'reversal'}
              onChange={() => setKind('reversal')}
            />
            The payment was recorded in error or did not clear
          </label>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-label font-medium">
            Amount ({invoice.currency})
            <input
              name="amount"
              inputMode="decimal"
              required
              defaultValue={payment.refundable}
              aria-invalid={errors.amount ? true : undefined}
              aria-describedby={described('amount')}
              className={inputClass}
            />
            {err('amount')}
          </label>
          <label className="grid gap-1 text-label font-medium">
            Dated
            <input
              type="date"
              name="refundedOn"
              required
              min={payment.receivedOn}
              max={today}
              defaultValue={today}
              aria-invalid={errors.refundedOn ? true : undefined}
              aria-describedby={described('refundedOn')}
              className={inputClass}
            />
            {err('refundedOn')}
          </label>
        </div>
        {kind === 'refund' ? (
          <label className="grid gap-1 text-label font-medium">
            Paid back by
            <select name="method" defaultValue={payment.method} className={inputClass}>
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {PAYMENT_METHOD_LABELS[m]}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="grid gap-1 text-label font-medium">
          Reason (internal)
          <textarea
            name="reason"
            rows={2}
            required
            maxLength={2000}
            aria-invalid={errors.reason ? true : undefined}
            aria-describedby={described('reason')}
            className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body font-normal"
          />
          {err('reason')}
        </label>
        <label className="grid gap-1 text-label font-medium">
          Reference (optional)
          <input name="reference" maxLength={200} className={inputClass} />
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={secondaryButton}>
            Cancel
          </button>
          <button type="submit" disabled={pending} className={primaryButton}>
            {kind === 'refund' ? 'Record refund' : 'Reverse payment'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
