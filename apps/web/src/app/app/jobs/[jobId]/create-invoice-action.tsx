'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Receipt } from 'lucide-react';
import type { Invoice } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { FormAlert } from '@/components/form';
import { primaryButton, secondaryButton } from '@/components/ui';
import { sendJson } from '@/lib/client-api';

/**
 * JOB-006 / FIN-008: bill the whole job, one visit of it, or a share of the job (progress
 * invoice) as a draft invoice. The whole-job invoice deducts progress invoices already issued.
 */
export function CreateInvoiceAction({
  organizationId,
  jobId,
  visits,
}: {
  organizationId: string;
  jobId: string;
  /** Visits that can be billed on their own, labelled for people. */
  visits: { id: string; label: string }[];
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scope, setScope] = useState('job');
  const [progressType, setProgressType] = useState<'percent' | 'amount'>('percent');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open) ref.current?.showModal();
  }, [open]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const value = String(new FormData(e.currentTarget).get('progressValue') ?? '').trim();
    setPending(true);
    setError(null);
    setFieldError(null);
    const body =
      scope === 'progress'
        ? {
            visitId: null,
            progress:
              progressType === 'percent'
                ? { type: 'percent', percent: value }
                : { type: 'amount', amount: value },
          }
        : { visitId: scope === 'job' ? null : scope };
    const result = await sendJson<Invoice>(`/api/v1/jobs/${jobId}/invoices`, body, {
      organizationId,
    });
    setPending(false);
    if (result.ok) {
      toast(`Created ${result.data.number}.`);
      router.push(`/app/invoices/${result.data.id}`);
      return;
    }
    const progressProblem = result.problem.errors?.find((x) => x.path.startsWith('body.progress'));
    if (progressProblem) setFieldError(progressProblem.message);
    else setError(result.problem.detail ?? 'The invoice was not created. Try again.');
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={secondaryButton}>
        <Receipt aria-hidden="true" className="size-4" />
        Create invoice
      </button>
      {open ? (
        <dialog
          ref={ref}
          aria-labelledby="create-invoice-title"
          onCancel={(e) => {
            e.preventDefault();
            setOpen(false);
          }}
          className="m-auto w-full max-w-md rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40"
        >
          <form onSubmit={submit} className="grid gap-3">
            <h2 id="create-invoice-title" className="text-title-sm font-semibold">
              Create an invoice
            </h2>
            {error ? <FormAlert>{error}</FormAlert> : null}
            <fieldset className="grid gap-2">
              <legend className="mb-1 text-label text-secondary">What are you billing?</legend>
              <label className="flex items-start gap-2 text-body">
                <input
                  type="radio"
                  name="scope"
                  value="job"
                  checked={scope === 'job'}
                  onChange={() => setScope('job')}
                  className="mt-1 size-4"
                />
                <span>
                  The whole job
                  <span className="block text-label text-secondary">
                    Copies the job’s line items and tax rate, less any progress invoices.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2 text-body">
                <input
                  type="radio"
                  name="scope"
                  value="progress"
                  checked={scope === 'progress'}
                  onChange={() => setScope('progress')}
                  className="mt-1 size-4"
                />
                <span>
                  Part of the job (progress invoice)
                  <span className="block text-label text-secondary">
                    A share of the job before tax; the final invoice deducts it.
                  </span>
                </span>
              </label>
              {scope === 'progress' ? (
                <div className="ml-6 grid grid-cols-[auto_1fr] items-end gap-2">
                  <label className="grid gap-1 text-label font-medium">
                    Bill by
                    <select
                      value={progressType}
                      onChange={(e) => setProgressType(e.target.value as 'percent' | 'amount')}
                      className="h-10 rounded-md border border-border-strong bg-surface px-2 text-body"
                    >
                      <option value="percent">Percentage</option>
                      <option value="amount">Amount</option>
                    </select>
                  </label>
                  <label className="grid gap-1 text-label font-medium">
                    {progressType === 'percent' ? 'Percent of the job' : 'Amount before tax'}
                    <input
                      name="progressValue"
                      inputMode="decimal"
                      required
                      aria-invalid={fieldError ? true : undefined}
                      aria-describedby={fieldError ? 'progress-error' : undefined}
                      className="h-10 rounded-md border border-border-strong bg-surface px-3 text-body font-normal aria-[invalid=true]:border-danger"
                    />
                  </label>
                  {fieldError ? (
                    <p
                      id="progress-error"
                      className="col-span-2 text-caption font-medium text-danger"
                    >
                      {fieldError}
                    </p>
                  ) : null}
                </div>
              ) : null}
              {visits.map((v) => (
                <label key={v.id} className="flex items-start gap-2 text-body">
                  <input
                    type="radio"
                    name="scope"
                    value={v.id}
                    checked={scope === v.id}
                    onChange={() => setScope(v.id)}
                    className="mt-1 size-4"
                  />
                  <span>
                    {v.label}
                    <span className="block text-label text-secondary">
                      Starts empty; add what this visit covered.
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
            <p className="text-caption text-secondary">
              The invoice starts as a draft you can check before issuing.
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setOpen(false)} className={secondaryButton}>
                Cancel
              </button>
              <button type="submit" disabled={pending} className={primaryButton}>
                Create draft
              </button>
            </div>
          </form>
        </dialog>
      ) : null}
    </>
  );
}
