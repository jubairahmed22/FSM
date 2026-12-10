'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Receipt } from 'lucide-react';
import type { Invoice } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { FormAlert } from '@/components/form';
import { primaryButton, secondaryButton } from '@/components/ui';
import { sendJson } from '@/lib/client-api';

/** JOB-006: bill the whole job, or one visit of it, as a draft invoice. */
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
  const [pending, setPending] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open) ref.current?.showModal();
  }, [open]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const scope = String(new FormData(e.currentTarget).get('scope') ?? 'job');
    setPending(true);
    setError(null);
    const result = await sendJson<Invoice>(
      `/api/v1/jobs/${jobId}/invoices`,
      { visitId: scope === 'job' ? null : scope },
      { organizationId },
    );
    setPending(false);
    if (result.ok) {
      toast(`Created ${result.data.number}.`);
      router.push(`/app/invoices/${result.data.id}`);
      return;
    }
    setError(result.problem.detail ?? 'The invoice was not created. Try again.');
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
                  defaultChecked
                  className="mt-1 size-4"
                />
                <span>
                  The whole job
                  <span className="block text-label text-secondary">
                    Copies the job’s line items and tax rate.
                  </span>
                </span>
              </label>
              {visits.map((v) => (
                <label key={v.id} className="flex items-start gap-2 text-body">
                  <input type="radio" name="scope" value={v.id} className="mt-1 size-4" />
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
