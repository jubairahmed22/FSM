'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import type { Invoice, RefundPreview } from '@fsm/contracts';
import { PAYMENT_METHODS, PAYMENT_PROVIDER_LABELS } from '@fsm/domain';
import { useFeedback } from '@/components/feedback';
import { FormAlert } from '@/components/form';
import { formatMoney, primaryButton, secondaryButton } from '@/components/ui';
import { fieldErrors, getJson, sendJson } from '@/lib/client-api';
import { PAYMENT_METHOD_LABELS } from '../status';
import { dialogClass, inputClass, useModal } from './invoice-actions';

type Payment = Invoice['payments'][number];

/**
 * FIN-007: give money back on a payment (refund), or take back a payment that was recorded in
 * error or did not clear (reversal). The payment itself stays on the record. A payment taken
 * online is refunded through the provider to where it came from, and counts once the provider
 * confirms; refunds at or above the business's approval amount wait for a second person.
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
          onDone={(message) => {
            setOpen(false);
            toast(message);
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
  onDone: (message: string) => void;
}) {
  const ref = useModal();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [kind, setKind] = useState<'refund' | 'reversal'>('refund');
  const [preview, setPreview] = useState<RefundPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const online = payment.onlineProvider !== null;
  const providerName = payment.onlineProvider
    ? PAYMENT_PROVIDER_LABELS[payment.onlineProvider]
    : '';

  useEffect(() => {
    let live = true;
    void getJson<RefundPreview>(
      `/api/v1/invoices/${invoice.id}/payments/${payment.id}/refund-preview`,
      organizationId,
    ).then((result) => {
      if (!live) return;
      if (result.ok) setPreview(result.data);
      else setPreviewError(result.problem.detail ?? 'Could not check this payment. Try again.');
    });
    return () => {
      live = false;
    };
  }, [invoice.id, payment.id, organizationId]);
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
    if (result.ok) onDone(outcome(result.data));
    else if (result.status === 422) setErrors(fieldErrors(result.problem));
    else setAlert(result.problem.detail ?? 'Nothing was recorded. Try again.');
  }

  /** What happened, read from the invoice that came back. */
  function outcome(after: Invoice): string {
    const now = after.payments.find((x) => x.id === payment.id);
    const before = new Set(payment.refundRequests.map((r) => r.id));
    const request = now?.refundRequests.find((r) => !before.has(r.id));
    if (request?.status === 'awaiting_approval')
      return 'Sent for approval. Nothing is refunded yet.';
    if (request?.status === 'processing') return `Refund pending at ${providerName}.`;
    if (online) return `Refunded through ${providerName}.`;
    return kind === 'refund' ? 'Refund recorded.' : 'Payment reversed.';
  }

  const destination = preview?.destination
    ? `the customer's ${preview.destination}`
    : 'the customer';
  const disputed = preview?.disputed === true;
  const threshold = preview?.approvalThreshold ?? null;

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
          {online ? `Refund through ${providerName}` : 'Refund or reverse a payment'}
        </h2>
        <p className="text-label text-secondary">
          {money(payment.amount)} received on {receivedOnText}; up to{' '}
          <span className="font-semibold tabular-nums text-primary">
            {money(payment.refundable)}
          </span>{' '}
          can still be taken back. The payment stays on the record, and this cannot be undone.
        </p>
        {online ? (
          <p className="text-label" data-testid="refund-destination">
            Paid online. The refund goes back to {destination} through {providerName}; it can take
            5–10 business days to arrive. {providerName} keeps its processing fee, and the refund
            counts once {providerName} confirms it.
          </p>
        ) : null}
        {threshold !== null ? (
          <p className="text-label text-secondary">
            Refunds of {money(threshold)} or more wait for someone else to approve them.
          </p>
        ) : null}
        {disputed ? (
          <FormAlert>
            The customer disputed this payment with their bank, so it cannot be refunded here.
            Respond to the dispute in your {providerName} Dashboard instead.
          </FormAlert>
        ) : null}
        {previewError ? <FormAlert>{previewError}</FormAlert> : null}
        {alert ? <FormAlert>{alert}</FormAlert> : null}
        {online ? null : (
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
        )}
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
          {online ? (
            <input type="hidden" name="refundedOn" value={today} />
          ) : (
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
          )}
        </div>
        {online ? (
          <input type="hidden" name="method" value={payment.method} />
        ) : kind === 'refund' ? (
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
          <button
            type="submit"
            disabled={pending || disputed || (online && !preview)}
            className={primaryButton}
          >
            {online
              ? preview?.destination
                ? `Refund to ${preview.destination}`
                : `Refund through ${providerName}`
              : kind === 'refund'
                ? 'Record refund'
                : 'Reverse payment'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
