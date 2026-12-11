'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Quote } from '@fsm/contracts';
import { PAYMENT_METHODS } from '@fsm/domain';
import { useFeedback } from '@/components/feedback';
import { FormAlert } from '@/components/form';
import { formatMoney, primaryButton, secondaryButton } from '@/components/ui';
import { fieldErrors, sendJson } from '@/lib/client-api';
import { PAYMENT_METHOD_LABELS } from '../../invoices/status';

const STATE_WORDS: Record<Quote['depositStatus']['state'], string> = {
  not_required: 'No deposit',
  on_approval: 'Due when the customer approves',
  due: 'Due — not received yet',
  received: 'Received',
  applied: 'Applied to the invoice',
};

/** QUO-007: the deposit asked for, and the one received, on a quote. */
export function DepositPanel({
  organizationId,
  locale,
  today,
  quote,
  canRecord,
  receivedOnText,
}: {
  organizationId: string;
  locale: string;
  today: string;
  quote: Quote;
  canRecord: boolean;
  /** The received date in the organization's date format. */
  receivedOnText: string | null;
}) {
  const router = useRouter();
  const { toast, confirm } = useFeedback();
  const [recording, setRecording] = useState(false);
  const status = quote.depositStatus;
  const money = (amount: string) => formatMoney(amount, quote.currency, locale);
  const rule =
    quote.deposit.type === 'percent'
      ? `${quote.deposit.percent}% of the approved total`
      : quote.deposit.type === 'fixed'
        ? `${money(quote.deposit.amount)} fixed`
        : null;

  async function remove() {
    const ok = await confirm({
      title: 'Remove the recorded deposit?',
      body: 'Use this only for a deposit recorded by mistake. The removal is kept in the history.',
      confirmLabel: 'Remove deposit',
      destructive: true,
    });
    if (!ok) return;
    const result = await sendJson(`/api/v1/quotes/${quote.id}/deposit`, undefined, {
      method: 'DELETE',
      organizationId,
    });
    if (result.ok) toast('Deposit removed.');
    else toast(result.problem.detail ?? 'The deposit was not removed.', 'error');
    router.refresh();
  }

  if (status.state === 'not_required') return null;
  return (
    <section
      aria-labelledby="deposit-heading"
      className="grid gap-2 rounded-lg border border-border bg-surface p-4 text-label"
    >
      <h2 id="deposit-heading" className="text-title-sm font-semibold">
        Deposit
      </h2>
      <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1">
        <dt className="text-secondary">Asked for</dt>
        <dd>{rule}</dd>
        {status.amount ? (
          <>
            <dt className="text-secondary">Amount</dt>
            <dd className="tabular-nums" data-testid="deposit-amount">
              {money(status.amount)}
            </dd>
          </>
        ) : null}
        <dt className="text-secondary">Status</dt>
        <dd data-testid="deposit-state">{STATE_WORDS[status.state]}</dd>
        {status.received ? (
          <>
            <dt className="text-secondary">Received</dt>
            <dd data-testid="deposit-received">
              <span className="tabular-nums">{money(status.received.amount)}</span> by{' '}
              {PAYMENT_METHOD_LABELS[status.received.method].toLowerCase()} on{' '}
              {receivedOnText ?? status.received.receivedOn}
              {status.received.reference ? ` · ${status.received.reference}` : ''}
              {status.received.recordedBy
                ? ` · recorded by ${status.received.recordedBy.name}`
                : ''}
            </dd>
          </>
        ) : null}
        {status.appliedTo ? (
          <>
            <dt className="text-secondary">Applied to</dt>
            <dd>
              <a href={`/app/invoices/${status.appliedTo.id}`} className="text-brand underline">
                {status.appliedTo.number}
              </a>
            </dd>
          </>
        ) : null}
      </dl>
      {status.state === 'received' ? (
        <p className="text-caption text-secondary">
          Taken off the job&apos;s invoice as a payment when that invoice is issued.
        </p>
      ) : null}
      {canRecord && status.state === 'due' ? (
        <button
          type="button"
          onClick={() => setRecording(true)}
          className={`${primaryButton} justify-self-start`}
        >
          Record deposit
        </button>
      ) : null}
      {canRecord && status.state === 'received' ? (
        <button
          type="button"
          onClick={() => void remove()}
          className={`${secondaryButton} justify-self-start text-danger`}
        >
          Remove deposit
        </button>
      ) : null}
      {recording ? (
        <RecordDepositDialog
          organizationId={organizationId}
          today={today}
          quote={quote}
          onClose={() => setRecording(false)}
          onDone={() => {
            setRecording(false);
            toast('Deposit recorded.');
            router.refresh();
          }}
        />
      ) : null}
    </section>
  );
}

const inputClass =
  'h-10 rounded-md border border-border-strong bg-surface px-3 text-body font-normal';

function RecordDepositDialog({
  organizationId,
  today,
  quote,
  onClose,
  onDone,
}: {
  organizationId: string;
  today: string;
  quote: Quote;
  onClose: () => void;
  onDone: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const text = (k: string) => String(data.get(k) ?? '').trim();
    setPending(true);
    setErrors({});
    setAlert(null);
    const result = await sendJson<Quote>(
      `/api/v1/quotes/${quote.id}/deposit`,
      {
        amount: text('amount'),
        method: text('method'),
        receivedOn: text('receivedOn'),
        reference: text('reference'),
      },
      { organizationId },
    );
    setPending(false);
    if (result.ok) onDone();
    else if (result.status === 422) setErrors(fieldErrors(result.problem));
    else setAlert(result.problem.detail ?? 'The deposit was not recorded. Try again.');
  }

  const err = (k: string) =>
    errors[k] ? (
      <span id={`deposit-${k}-error`} className="text-caption font-normal text-danger">
        {errors[k]}
      </span>
    ) : null;
  return (
    <dialog
      ref={ref}
      aria-labelledby="deposit-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="m-auto w-full max-w-md rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40"
    >
      <form onSubmit={submit} className="grid gap-3" noValidate>
        <h2 id="deposit-title" className="text-title-sm font-semibold">
          Record the deposit for {quote.number}
        </h2>
        {alert ? <FormAlert>{alert}</FormAlert> : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-label font-medium">
            Amount ({quote.currency})
            <input
              name="amount"
              inputMode="decimal"
              required
              autoFocus
              defaultValue={quote.depositStatus.amount ?? ''}
              aria-invalid={errors.amount ? true : undefined}
              aria-describedby={errors.amount ? 'deposit-amount-error' : undefined}
              className={inputClass}
            />
            {err('amount')}
          </label>
          <label className="grid gap-1 text-label font-medium">
            Received on
            <input
              type="date"
              name="receivedOn"
              required
              max={today}
              defaultValue={today}
              aria-invalid={errors.receivedOn ? true : undefined}
              aria-describedby={errors.receivedOn ? 'deposit-receivedOn-error' : undefined}
              className={inputClass}
            />
            {err('receivedOn')}
          </label>
        </div>
        <label className="grid gap-1 text-label font-medium">
          Method
          <select name="method" defaultValue="bank_transfer" className={inputClass}>
            {PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {PAYMENT_METHOD_LABELS[m]}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-label font-medium">
          Reference (optional)
          <input
            name="reference"
            maxLength={200}
            placeholder="Check number or transfer reference"
            className={inputClass}
          />
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={secondaryButton}>
            Cancel
          </button>
          <button type="submit" disabled={pending} className={primaryButton}>
            Record deposit
          </button>
        </div>
      </form>
    </dialog>
  );
}
