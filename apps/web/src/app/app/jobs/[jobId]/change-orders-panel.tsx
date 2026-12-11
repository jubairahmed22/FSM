'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { CatalogItem, ChangeOrder } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { Field, FormAlert, PrimaryButton, TextInput } from '@/components/form';
import { LineItemsEditor, toLineInputs, type DraftLine } from '@/components/line-items-editor';
import { formatMoney, secondaryButton } from '@/components/ui';
import { fieldErrors, sendJson } from '@/lib/client-api';

const STATUS_WORDS: Record<ChangeOrder['status'], string> = {
  pending: 'Waiting for approval',
  approved: 'Approved',
  declined: 'Declined',
  cancelled: 'Cancelled',
};

const STATUS_TONE: Record<ChangeOrder['status'], string> = {
  pending: 'border-warning/50 bg-warning-subtle text-warning',
  approved: 'border-success/50 bg-success-subtle text-success',
  declined: 'border-border-strong bg-surface-muted text-secondary',
  cancelled: 'border-border-strong bg-surface-muted text-secondary',
};

const textareaClass = 'rounded-md border border-border-strong bg-surface px-3 py-2 text-body';

/**
 * JOB-007: extra work found on a job is priced as a change order and joins the job's lines only
 * once the customer approves it, or once an emergency override is recorded with its reason.
 */
export function ChangeOrdersPanel({
  organizationId,
  locale,
  jobId,
  currency,
  taxRate,
  catalog,
  changeOrders,
  decidedText,
  canCreate,
  canDecide,
}: {
  organizationId: string;
  locale: string;
  jobId: string;
  currency: string;
  taxRate: string;
  catalog: CatalogItem[];
  changeOrders: ChangeOrder[];
  /** Decision times in the organization's date format, by change order id. */
  decidedText: Record<string, string>;
  /** Open job and job.update: new change orders and approvals. */
  canCreate: boolean;
  /** job.update: decline or cancel, also once the job is closed. */
  canDecide: boolean;
}) {
  const router = useRouter();
  const { toast, confirm } = useFeedback();
  const [creating, setCreating] = useState(false);
  const [approving, setApproving] = useState<ChangeOrder | null>(null);
  const money = (amount: string) => formatMoney(amount, currency, locale);
  const base = `/api/v1/jobs/${jobId}/change-orders`;

  async function close(co: ChangeOrder, decision: 'decline' | 'cancel') {
    const ok = await confirm(
      decision === 'decline'
        ? {
            title: `Mark CO-${co.number} as declined?`,
            body: 'The customer did not agree. The job keeps its current lines.',
            confirmLabel: 'Mark declined',
          }
        : {
            title: `Cancel CO-${co.number}?`,
            body: 'Use this when the extra work is no longer needed. The job keeps its current lines.',
            confirmLabel: 'Cancel change order',
            destructive: true,
          },
    );
    if (!ok) return;
    const result = await sendJson<ChangeOrder>(
      `${base}/${co.id}/decision`,
      { decision, version: co.version },
      { organizationId },
    );
    if (result.ok) toast(decision === 'decline' ? 'Marked declined.' : 'Change order cancelled.');
    else toast(result.problem.detail ?? 'The change order was not changed.', 'error');
    router.refresh();
  }

  if (changeOrders.length === 0 && !canCreate) return null;
  return (
    <section
      aria-labelledby="change-orders-heading"
      className="grid gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="change-orders-heading" className="text-title-sm font-semibold">
          Change orders
        </h2>
        {canCreate && !creating ? (
          <button type="button" onClick={() => setCreating(true)} className={secondaryButton}>
            Add change order
          </button>
        ) : null}
      </div>
      {changeOrders.length === 0 && !creating ? (
        <p className="text-body text-secondary">
          Price extra work found on the job here. It is added to the job only once approved.
        </p>
      ) : null}
      {creating ? (
        <CreateChangeOrderForm
          organizationId={organizationId}
          locale={locale}
          url={base}
          currency={currency}
          taxRate={taxRate}
          catalog={catalog}
          onCancel={() => setCreating(false)}
          onDone={(co) => {
            setCreating(false);
            toast(`CO-${co.number} added. Get it approved to add it to the job.`);
            router.refresh();
          }}
        />
      ) : null}
      <ul className="grid gap-3">
        {changeOrders.map((co) => (
          <li
            key={co.id}
            data-testid="change-order"
            className="grid gap-2 rounded-md border border-border p-3"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-medium">
                CO-{co.number} · {co.title}
              </p>
              <span
                data-testid="change-order-status"
                className={`rounded-full border px-2 py-0.5 text-caption font-medium ${STATUS_TONE[co.status]}`}
              >
                {STATUS_WORDS[co.status]}
              </span>
            </div>
            {co.description ? (
              <p className="whitespace-pre-line text-label text-secondary">{co.description}</p>
            ) : null}
            <ul className="grid gap-0.5 text-label">
              {co.lines.map((l) => (
                <li key={l.position} className="flex justify-between gap-3">
                  <span>
                    {l.name} × {l.quantity}
                  </span>
                  <span className="tabular-nums">{money(l.lineTotal)}</span>
                </li>
              ))}
            </ul>
            <p className="flex justify-between gap-3 text-label font-semibold">
              <span>Total{/^0(\.0+)?$/.test(co.totals.tax) ? '' : ' incl. tax'}</span>
              <span className="tabular-nums" data-testid="change-order-total">
                {money(co.totals.total)}
              </span>
            </p>
            {co.status !== 'pending' ? (
              <p className="text-caption text-secondary" data-testid="change-order-decision">
                {co.approval === 'customer'
                  ? `Approved by ${co.approverName}`
                  : co.approval === 'emergency_override'
                    ? 'Emergency override'
                    : STATUS_WORDS[co.status]}
                {co.decidedBy ? `, recorded by ${co.decidedBy.name}` : ''}
                {decidedText[co.id] ? ` on ${decidedText[co.id]}` : ''}
                {co.decisionNote ? ` — ${co.decisionNote}` : ''}
              </p>
            ) : null}
            {co.status === 'pending' && canDecide ? (
              <div className="flex flex-wrap gap-2">
                {canCreate ? (
                  <button
                    type="button"
                    onClick={() => setApproving(co)}
                    className={secondaryButton}
                  >
                    Record approval
                  </button>
                ) : null}
                {canCreate ? (
                  <button
                    type="button"
                    onClick={() => void close(co, 'decline')}
                    className={secondaryButton}
                  >
                    Declined
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => void close(co, 'cancel')}
                  className={`${secondaryButton} text-danger`}
                >
                  Cancel
                </button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {approving ? (
        <ApproveDialog
          organizationId={organizationId}
          url={`${base}/${approving.id}/decision`}
          changeOrder={approving}
          totalText={money(approving.totals.total)}
          onClose={() => setApproving(null)}
          onDone={() => {
            setApproving(null);
            toast('Approved. The lines were added to the job.');
            router.refresh();
          }}
        />
      ) : null}
    </section>
  );
}

function CreateChangeOrderForm({
  organizationId,
  locale,
  url,
  currency,
  taxRate,
  catalog,
  onCancel,
  onDone,
}: {
  organizationId: string;
  locale: string;
  url: string;
  currency: string;
  taxRate: string;
  catalog: CatalogItem[];
  onCancel: () => void;
  onDone: (co: ChangeOrder) => void;
}) {
  const [lines, setLines] = useState<DraftLine[]>([]);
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
    const result = await sendJson<ChangeOrder>(
      url,
      { title: text('co-title'), description: text('co-description'), lines: toLineInputs(lines) },
      { organizationId },
    );
    setPending(false);
    if (result.ok) {
      onDone(result.data);
      return;
    }
    if (result.status === 422) {
      const found = fieldErrors(result.problem);
      setErrors({
        ...found,
        ...(found.title ? { 'co-title': found.title } : {}),
      });
      setAlert(
        result.problem.errors?.find((x) => x.path === 'body.lines')?.message ??
          'Some fields need attention.',
      );
    } else {
      setAlert(result.problem.detail ?? 'The change order was not saved. Try again.');
    }
  }

  return (
    <form
      onSubmit={submit}
      aria-label="New change order"
      className="grid gap-3 rounded-md border border-border bg-surface-muted p-3"
      noValidate
    >
      {alert ? <FormAlert>{alert}</FormAlert> : null}
      <Field id="co-title" label="What is the extra work?" error={errors['co-title']}>
        <TextInput id="co-title" required maxLength={200} error={errors['co-title']} />
      </Field>
      <Field id="co-description" label="Why it is needed (optional)">
        <textarea
          id="co-description"
          name="co-description"
          rows={2}
          maxLength={10000}
          className={textareaClass}
        />
      </Field>
      <LineItemsEditor
        lines={lines}
        setLines={setLines}
        catalog={catalog}
        currency={currency}
        locale={locale}
        taxRate={taxRate}
        errors={errors}
        noun="change order"
        testId="change-order"
      />
      <div className="flex flex-wrap gap-2">
        <PrimaryButton pending={pending}>Save change order</PrimaryButton>
        <button type="button" onClick={onCancel} className={secondaryButton}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function ApproveDialog({
  organizationId,
  url,
  changeOrder,
  totalText,
  onClose,
  onDone,
}: {
  organizationId: string;
  url: string;
  changeOrder: ChangeOrder;
  totalText: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  const [approval, setApproval] = useState<'customer' | 'emergency_override'>('customer');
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
    const result = await sendJson<ChangeOrder>(
      url,
      {
        decision: 'approve',
        approval,
        ...(approval === 'customer' ? { approverName: text('approverName') } : {}),
        note: text('note'),
        version: changeOrder.version,
      },
      { organizationId },
    );
    setPending(false);
    if (result.ok) onDone();
    else if (result.status === 422) setErrors(fieldErrors(result.problem));
    else setAlert(result.problem.detail ?? 'The approval was not recorded. Try again.');
  }

  const override = approval === 'emergency_override';
  return (
    <dialog
      ref={ref}
      aria-labelledby="approve-co-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="m-auto w-full max-w-md rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40"
    >
      <form onSubmit={submit} className="grid gap-3" noValidate>
        <h2 id="approve-co-title" className="text-title-sm font-semibold">
          Approve CO-{changeOrder.number}
        </h2>
        <p className="text-label text-secondary">
          {totalText} will be added to the job&apos;s lines and totals. This cannot be undone.
        </p>
        {alert ? <FormAlert>{alert}</FormAlert> : null}
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-label font-medium">Who approved it?</legend>
          <label className="flex items-center gap-2 text-body">
            <input
              type="radio"
              name="approval"
              checked={!override}
              onChange={() => setApproval('customer')}
            />
            The customer
          </label>
          <label className="flex items-center gap-2 text-body">
            <input
              type="radio"
              name="approval"
              checked={override}
              onChange={() => setApproval('emergency_override')}
            />
            Nobody yet — emergency override
          </label>
        </fieldset>
        {override ? null : (
          <Field
            id="approverName"
            label="Approved by"
            hint="Name and how, e.g. “Pat Lee, signed on site”."
            error={errors.approverName}
          >
            <TextInput
              id="approverName"
              required
              autoFocus
              maxLength={200}
              error={errors.approverName}
            />
          </Field>
        )}
        <Field
          id="note"
          label={override ? 'Why the work could not wait' : 'Note (optional)'}
          error={errors.note}
        >
          <textarea
            id="note"
            name="note"
            rows={2}
            maxLength={2000}
            required={override}
            aria-invalid={errors.note ? true : undefined}
            aria-describedby={errors.note ? 'note-error' : undefined}
            className={textareaClass}
          />
        </Field>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onClose} className={secondaryButton}>
            Back
          </button>
          <PrimaryButton pending={pending}>
            {override ? 'Record override' : 'Record approval'}
          </PrimaryButton>
        </div>
      </form>
    </dialog>
  );
}
