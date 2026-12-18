import Link from 'next/link';
import type { InvoiceSummary, Job } from '@fsm/contracts';
import { currencyMinorDigits, fromMinor, jobBillingSummary, toMinor } from '@fsm/domain';
import { formatMoney } from '@/components/ui';
import { apiGet } from '@/lib/api';
import { LinkedInvoices } from '../../invoices/linked-invoices';

/**
 * VIS-031: the project's money, read from its job's quote and invoices. Nothing here is stored
 * on the project; billing is done on the job, so a project never has a ledger of its own.
 */
export async function BillingPanel({
  organizationId,
  locale,
  jobId,
}: {
  organizationId: string;
  locale: string;
  jobId: string | null;
}) {
  const heading = (
    <h2 id="billing-heading" className="text-title-sm font-semibold">
      Billing
    </h2>
  );
  if (!jobId) {
    return (
      <section
        aria-labelledby="billing-heading"
        className="grid gap-2 rounded-lg border border-border bg-surface p-4"
      >
        {heading}
        <p className="text-body text-secondary">
          This project has no job. Quotes, invoices and payments belong to jobs; link a job to see
          them here.
        </p>
      </section>
    );
  }
  const [job, invoices] = await Promise.all([
    apiGet<Job>(`/jobs/${jobId}`, organizationId),
    apiGet<{ data: InvoiceSummary[] }>(
      `/invoices?${new URLSearchParams({ jobId, status: 'all', limit: '100' })}`,
      organizationId,
    ),
  ]);
  if (!job.body || !invoices.body) {
    return (
      <section aria-labelledby="billing-heading" className="grid gap-2">
        {heading}
        <p role="alert" className="text-danger">
          Billing could not be loaded.
        </p>
      </section>
    );
  }
  const j = job.body;
  const digits = currencyMinorDigits(j.currency);
  const same = invoices.body.data.filter((i) => i.currency === j.currency);
  const s = jobBillingSummary(
    toMinor(j.totals.total, digits),
    same.map((i) => ({
      lifecycle: i.lifecycle,
      totalMinor: toMinor(i.total, digits),
      creditedMinor: toMinor(i.credited, digits),
      paidMinor: toMinor(i.paid, digits),
    })),
  );
  const money = (minor: bigint) => formatMoney(fromMinor(minor, digits), j.currency, locale);
  const rows: [string, bigint, string][] = [
    ['Job value', s.jobValueMinor, 'job-value'],
    ['Invoiced', s.invoicedMinor, 'invoiced'],
    ...(s.creditedMinor > 0n
      ? [['Credited', s.creditedMinor, 'credited'] as [string, bigint, string]]
      : []),
    ['Paid', s.paidMinor, 'paid'],
    ['Outstanding', s.outstandingMinor, 'outstanding'],
    ...(s.draftMinor > 0n
      ? [['In draft invoices', s.draftMinor, 'draft'] as [string, bigint, string]]
      : []),
    ['Left to invoice', s.leftToInvoiceMinor, 'left'],
  ];
  return (
    <section aria-labelledby="billing-heading" className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {heading}
        <Link href={`/app/jobs/${j.id}`} className="text-label text-brand underline">
          Bill from job {j.number}
        </Link>
      </div>
      <p className="text-label text-secondary">
        From the job&apos;s quote, change orders and invoices
        {j.quote ? (
          <>
            {' '}
            (quote{' '}
            <Link
              href={`/app/quotes/${j.quote.id}/revisions/${j.quote.revision}`}
              className="text-brand underline"
            >
              {j.quote.number}
            </Link>
            )
          </>
        ) : null}
        . Nothing is kept on the project itself.
      </p>
      <dl
        data-testid="project-billing"
        className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-lg border border-border bg-surface p-4 text-label sm:grid-cols-4"
      >
        {rows.map(([label, value, id]) => (
          <div key={id} className="grid gap-0.5" data-testid={`billing-${id}`}>
            <dt className="text-secondary">{label}</dt>
            <dd className="font-semibold tabular-nums">{money(value)}</dd>
          </div>
        ))}
      </dl>
      {s.overInvoiced ? (
        <p role="status" className="text-label text-warning">
          The job&apos;s invoices add up to more than its current value. Check for a missing change
          order or an invoice to void.
        </p>
      ) : null}
      <LinkedInvoices
        organizationId={organizationId}
        locale={locale}
        filter={{ jobId: j.id }}
        emptyText="Create the first invoice from the job."
      />
    </section>
  );
}
