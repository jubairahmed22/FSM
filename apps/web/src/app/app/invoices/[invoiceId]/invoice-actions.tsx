'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CircleDollarSign, Copy, Link2Off, Send, Share2 } from 'lucide-react';
import type { Invoice, InvoiceShared } from '@fsm/contracts';
import { PAYMENT_METHODS } from '@fsm/domain';
import { useFeedback } from '@/components/feedback';
import { FormAlert } from '@/components/form';
import { ReasonDialog } from '@/components/reason-dialog';
import { formatMoney, primaryButton, secondaryButton } from '@/components/ui';
import { fieldErrors, sendJson } from '@/lib/client-api';
import { PAYMENT_METHOD_LABELS } from '../status';

/** FIN-002/003/005: issue and send, share or turn off the customer link, record payments, void. */
export function InvoiceActions({
  organizationId,
  locale,
  today,
  invoice,
  customerEmail,
  canIssue,
  canRecord,
  canVoid,
}: {
  organizationId: string;
  locale: string;
  /** The organization's calendar date, the latest allowed payment date. */
  today: string;
  invoice: Invoice;
  customerEmail: string | null;
  canIssue: boolean;
  canRecord: boolean;
  canVoid: boolean;
}) {
  const router = useRouter();
  const { toast, confirm } = useFeedback();
  const [dialog, setDialog] = useState<'issue' | 'share' | 'pay' | 'void' | 'credit' | null>(null);
  const [shared, setShared] = useState<InvoiceShared | null>(null);
  const [busy, setBusy] = useState(false);
  const actions = new Set(invoice.allowedActions);
  const issuable = canIssue && actions.has('issue');
  const shareable = canIssue && invoice.lifecycle === 'issued';
  const payable = canRecord && actions.has('record_payment');
  const voidable = canVoid && actions.has('void');
  // FIN-007: credit notes need the same permission as voiding.
  const creditable = canVoid && actions.has('credit');

  async function revokeLink() {
    const ok = await confirm({
      title: 'Turn off the customer link?',
      body: 'The customer will no longer be able to open this invoice until you share a new link.',
      confirmLabel: 'Turn off link',
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    const result = await sendJson(`/api/v1/invoices/${invoice.id}/link/revoke`, undefined, {
      organizationId,
    });
    setBusy(false);
    if (result.ok) {
      toast('The customer link is turned off.');
      router.refresh();
    } else toast(result.problem.detail ?? 'The link was not turned off.', 'error');
  }

  async function voidInvoice(reason: string) {
    setBusy(true);
    const result = await sendJson(
      `/api/v1/invoices/${invoice.id}/void`,
      { version: invoice.version, reason },
      { organizationId },
    );
    setBusy(false);
    setDialog(null);
    if (result.ok) {
      toast(`${invoice.number} was voided.`);
      router.refresh();
    } else {
      toast(result.problem.detail ?? 'The invoice was not voided.', 'error');
      if (result.status === 409) router.refresh();
    }
  }

  if (!issuable && !shareable && !payable && !voidable) return null;
  return (
    <>
      {payable ? (
        <button type="button" onClick={() => setDialog('pay')} className={primaryButton}>
          <CircleDollarSign aria-hidden="true" className="size-4" />
          Record payment
        </button>
      ) : null}
      {issuable ? (
        <button type="button" onClick={() => setDialog('issue')} className={primaryButton}>
          <Send aria-hidden="true" className="size-4" />
          Issue invoice
        </button>
      ) : null}
      {shareable ? (
        <button type="button" onClick={() => setDialog('share')} className={secondaryButton}>
          <Share2 aria-hidden="true" className="size-4" />
          {invoice.link ? 'New link' : 'Share link'}
        </button>
      ) : null}
      {shareable && invoice.link ? (
        <button type="button" disabled={busy} onClick={revokeLink} className={secondaryButton}>
          <Link2Off aria-hidden="true" className="size-4" />
          Turn off link
        </button>
      ) : null}
      {creditable ? (
        <button type="button" onClick={() => setDialog('credit')} className={secondaryButton}>
          Credit note
        </button>
      ) : null}
      {voidable ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => setDialog('void')}
          className={`${secondaryButton} text-danger`}
        >
          Void invoice
        </button>
      ) : null}
      {dialog === 'issue' || dialog === 'share' ? (
        <SendDialog
          mode={dialog}
          organizationId={organizationId}
          invoice={invoice}
          defaultEmail={customerEmail}
          onClose={() => setDialog(null)}
          onDone={(result) => {
            setDialog(null);
            setShared(result);
            router.refresh();
          }}
        />
      ) : null}
      {dialog === 'pay' ? (
        <PaymentDialog
          organizationId={organizationId}
          locale={locale}
          today={today}
          invoice={invoice}
          onClose={() => setDialog(null)}
          onDone={(next) => {
            setDialog(null);
            toast(
              next.status === 'paid'
                ? `${next.number} is paid in full.`
                : `Payment recorded. ${formatMoney(next.balance, next.currency, locale)} still due.`,
            );
            router.refresh();
          }}
        />
      ) : null}
      {dialog === 'credit' ? (
        <CreditNoteDialog
          organizationId={organizationId}
          locale={locale}
          today={today}
          invoice={invoice}
          onClose={() => setDialog(null)}
          onDone={(next) => {
            setDialog(null);
            const note = next.creditNotes[next.creditNotes.length - 1];
            toast(`Credit note ${note?.number ?? ''} issued.`);
            router.refresh();
          }}
        />
      ) : null}
      {dialog === 'void' ? (
        <ReasonDialog
          title={`Void ${invoice.number}`}
          hint="The invoice stays in history with its number, and the customer link stops working."
          confirmLabel="Void invoice"
          onCancel={() => setDialog(null)}
          onSubmit={(reason) => void voidInvoice(reason)}
        />
      ) : null}
      {shared ? <LinkDialog shared={shared} onClose={() => setShared(null)} /> : null}
    </>
  );
}

export function useModal() {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return ref;
}

export const dialogClass =
  'm-auto w-full max-w-md rounded-lg border border-border bg-surface p-5 text-left text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40';
export const inputClass =
  'h-10 rounded-md border border-border-strong bg-surface px-3 text-body font-normal';

function SendDialog({
  mode,
  organizationId,
  invoice,
  defaultEmail,
  onClose,
  onDone,
}: {
  mode: 'issue' | 'share';
  organizationId: string;
  invoice: Invoice;
  defaultEmail: string | null;
  onClose: () => void;
  onDone: (shared: InvoiceShared) => void;
}) {
  const ref = useModal();
  const [emailIt, setEmailIt] = useState(Boolean(defaultEmail));
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = emailIt ? String(new FormData(e.currentTarget).get('email') ?? '').trim() : null;
    setPending(true);
    setError(null);
    const result = await sendJson<InvoiceShared>(
      `/api/v1/invoices/${invoice.id}/${mode}`,
      mode === 'issue' ? { version: invoice.version, email } : { email },
      { organizationId },
    );
    setPending(false);
    if (result.ok) onDone(result.data);
    else if (result.status === 422)
      setError(
        fieldErrors(result.problem).email ??
          result.problem.errors?.[0]?.message ??
          'Check the details.',
      );
    else setError(result.problem.detail ?? 'The invoice was not issued. Try again.');
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="send-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className={dialogClass}
    >
      <form onSubmit={submit} className="grid gap-3">
        <h2 id="send-title" className="text-title-sm font-semibold">
          {mode === 'issue' ? `Issue ${invoice.number}` : `New link for ${invoice.number}`}
        </h2>
        <p className="text-label text-secondary">
          {mode === 'issue'
            ? 'Issuing dates the invoice today and locks it: it can no longer be edited, only paid or voided. The customer gets a private link to view and download it.'
            : 'This replaces the current customer link; the old link stops working.'}
        </p>
        {error ? <FormAlert>{error}</FormAlert> : null}
        <label className="flex items-center gap-2 text-body">
          <input
            type="checkbox"
            checked={emailIt}
            onChange={(e) => setEmailIt(e.target.checked)}
            className="size-4"
          />
          Email the link to the customer
        </label>
        {emailIt ? (
          <label className="grid gap-1 text-label font-medium">
            Email address
            <input
              type="email"
              name="email"
              required
              autoFocus
              defaultValue={defaultEmail ?? ''}
              className={inputClass}
            />
          </label>
        ) : (
          <p className="text-caption text-secondary">
            You will get a link to copy and send yourself.
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={secondaryButton}>
            Cancel
          </button>
          <button type="submit" disabled={pending} className={primaryButton}>
            {mode === 'issue' ? 'Issue invoice' : 'Create link'}
          </button>
        </div>
      </form>
    </dialog>
  );
}

function PaymentDialog({
  organizationId,
  locale,
  today,
  invoice,
  onClose,
  onDone,
}: {
  organizationId: string;
  locale: string;
  today: string;
  invoice: Invoice;
  onClose: () => void;
  onDone: (invoice: Invoice) => void;
}) {
  const ref = useModal();
  // One key per dialog: a double click or a retried request records the payment once.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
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
    const result = await sendJson<Invoice>(
      `/api/v1/invoices/${invoice.id}/payments`,
      {
        amount: text('amount'),
        method: text('method'),
        receivedOn: text('receivedOn'),
        reference: text('reference'),
        notes: text('notes'),
        idempotencyKey,
        sendReceipt: data.get('sendReceipt') === 'on',
      },
      { organizationId },
    );
    setPending(false);
    if (result.ok) onDone(result.data);
    else if (result.status === 422) setErrors(fieldErrors(result.problem));
    else setAlert(result.problem.detail ?? 'The payment was not recorded. Try again.');
  }

  const err = (k: string) =>
    errors[k] ? (
      <span id={`${k}-error`} className="text-caption font-normal text-danger">
        {errors[k]}
      </span>
    ) : null;
  return (
    <dialog
      ref={ref}
      aria-labelledby="pay-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className={dialogClass}
    >
      <form onSubmit={submit} className="grid gap-3" noValidate>
        <h2 id="pay-title" className="text-title-sm font-semibold">
          Record a payment for {invoice.number}
        </h2>
        <p className="text-label text-secondary">
          Balance due:{' '}
          <span className="font-semibold tabular-nums text-primary">
            {formatMoney(invoice.balance, invoice.currency, locale)}
          </span>
          . Payments cannot be edited or deleted once recorded.
        </p>
        {alert ? <FormAlert>{alert}</FormAlert> : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-label font-medium">
            Amount ({invoice.currency})
            <input
              name="amount"
              inputMode="decimal"
              required
              autoFocus
              defaultValue={invoice.balance}
              aria-invalid={errors.amount ? true : undefined}
              aria-describedby={errors.amount ? 'amount-error' : undefined}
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
              aria-describedby={errors.receivedOn ? 'receivedOn-error' : undefined}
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
        <label className="grid gap-1 text-label font-medium">
          Notes (optional)
          <textarea
            name="notes"
            rows={2}
            maxLength={2000}
            className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body font-normal"
          />
        </label>
        <label className="flex items-center gap-2 text-label font-medium">
          <input type="checkbox" name="sendReceipt" className="size-4" />
          Email a receipt to the customer
          <span className="font-normal text-secondary">(if they have an email address)</span>
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={secondaryButton}>
            Cancel
          </button>
          <button type="submit" disabled={pending} className={primaryButton}>
            Record payment
          </button>
        </div>
      </form>
    </dialog>
  );
}

function LinkDialog({ shared, onClose }: { shared: InvoiceShared; onClose: () => void }) {
  const ref = useModal();
  const { toast } = useFeedback();
  return (
    <dialog
      ref={ref}
      aria-labelledby="link-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className={dialogClass}
    >
      <div className="grid gap-3">
        <h2 id="link-title" className="text-title-sm font-semibold">
          {shared.emailed ? 'Invoice emailed' : 'Customer link ready'}
        </h2>
        <p className="text-label text-secondary">
          This link is shown only now. Anyone with it can view the invoice, so share it only with
          the customer.
        </p>
        <label className="grid gap-1 text-label font-medium">
          Customer link
          <input
            readOnly
            value={shared.customerUrl}
            onFocus={(e) => e.currentTarget.select()}
            className="h-10 rounded-md border border-border-strong bg-surface-muted px-3 text-label font-normal"
          />
        </label>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className={secondaryButton}
            onClick={() =>
              void navigator.clipboard
                .writeText(shared.customerUrl)
                .then(() => toast('Link copied.'))
                .catch(() => toast('Copy the link from the field instead.', 'error'))
            }
          >
            <Copy aria-hidden="true" className="size-4" />
            Copy link
          </button>
          <button type="button" onClick={onClose} className={primaryButton}>
            Done
          </button>
        </div>
      </div>
    </dialog>
  );
}

/** FIN-007: reduce what is owed without changing the issued invoice. */
function CreditNoteDialog({
  organizationId,
  locale,
  today,
  invoice,
  onClose,
  onDone,
}: {
  organizationId: string;
  locale: string;
  today: string;
  invoice: Invoice;
  onClose: () => void;
  onDone: (invoice: Invoice) => void;
}) {
  const ref = useModal();
  const [idempotencyKey] = useState(() => crypto.randomUUID());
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
    const result = await sendJson<Invoice>(
      `/api/v1/invoices/${invoice.id}/credit-notes`,
      {
        amount: text('amount'),
        issuedOn: text('issuedOn'),
        reason: text('reason'),
        idempotencyKey,
      },
      { organizationId },
    );
    setPending(false);
    if (result.ok) onDone(result.data);
    else if (result.status === 422) setErrors(fieldErrors(result.problem));
    else setAlert(result.problem.detail ?? 'The credit note was not issued. Try again.');
  }

  const err = (k: string) =>
    errors[k] ? (
      <span id={`credit-${k}-error`} className="text-caption font-normal text-danger">
        {errors[k]}
      </span>
    ) : null;
  const described = (k: string) => (errors[k] ? `credit-${k}-error` : undefined);
  return (
    <dialog
      ref={ref}
      aria-labelledby="credit-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className={dialogClass}
    >
      <form onSubmit={submit} className="grid gap-3" noValidate>
        <h2 id="credit-title" className="text-title-sm font-semibold">
          Credit note for {invoice.number}
        </h2>
        <p className="text-label text-secondary">
          Lowers what the customer owes; the invoice itself is not changed. Up to the balance of{' '}
          <span className="font-semibold tabular-nums text-primary">
            {formatMoney(invoice.balance, invoice.currency, locale)}
          </span>
          . If the customer already paid, refund the payment first. Credit notes cannot be edited or
          deleted.
        </p>
        {alert ? <FormAlert>{alert}</FormAlert> : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-label font-medium">
            Amount ({invoice.currency})
            <input
              name="amount"
              inputMode="decimal"
              required
              autoFocus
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
              name="issuedOn"
              required
              max={today}
              min={invoice.issueDate ?? undefined}
              defaultValue={today}
              aria-invalid={errors.issuedOn ? true : undefined}
              aria-describedby={described('issuedOn')}
              className={inputClass}
            />
            {err('issuedOn')}
          </label>
        </div>
        <label className="grid gap-1 text-label font-medium">
          Reason (shown to the customer)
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
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={secondaryButton}>
            Cancel
          </button>
          <button type="submit" disabled={pending} className={primaryButton}>
            Issue credit note
          </button>
        </div>
      </form>
    </dialog>
  );
}
