import Link from 'next/link';
import { Receipt } from 'lucide-react';
import type { InvoiceSummary } from '@fsm/contracts';
import { EmptyState } from '@fsm/design-system';
import { formatMoney } from '@/components/ui';
import { apiGet } from '@/lib/api';
import { InvoiceStatusBadge } from './status';

/** Invoices of one customer or job, with the outstanding balance (CUS-002, JOB-006). */
export async function LinkedInvoices({
  organizationId,
  locale,
  filter,
  emptyText,
  showBalance = false,
}: {
  organizationId: string;
  locale: string;
  filter: { customerId: string } | { jobId: string };
  emptyText: string;
  showBalance?: boolean;
}) {
  const query = new URLSearchParams({ ...filter, status: 'all', limit: '50' });
  const { body } = await apiGet<{ data: InvoiceSummary[] }>(`/invoices?${query}`, organizationId);
  if (!body)
    return (
      <p role="alert" className="text-danger">
        Invoices could not be loaded.
      </p>
    );
  if (body.data.length === 0) {
    return (
      <EmptyState icon={<Receipt className="size-8" />} title="No invoices yet">
        {emptyText}
      </EmptyState>
    );
  }
  const outstanding = body.data.filter((i) => i.lifecycle === 'issued');
  const currency = body.data[0]!.currency;
  const minor = (v: string) => Math.round(Number(v) * 100);
  const owed = outstanding.reduce((sum, i) => sum + minor(i.balance), 0);
  return (
    <div className="grid gap-3">
      {showBalance && outstanding.every((i) => i.currency === currency) ? (
        <p data-testid="customer-balance" className="text-body">
          <span className="text-secondary">Outstanding balance: </span>
          <span className="font-semibold tabular-nums">
            {formatMoney((owed / 100).toFixed(2), currency, locale)}
          </span>
          {outstanding.some((i) => i.overdue) ? (
            <span className="ml-2 text-label text-danger">includes overdue invoices</span>
          ) : null}
        </p>
      ) : null}
      <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
        {body.data.map((q) => (
          <li
            key={q.id}
            data-testid="linked-invoice"
            className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
          >
            <Link href={`/app/invoices/${q.id}`} className="font-medium text-brand hover:underline">
              {q.number} · {q.title}
            </Link>
            {q.progress ? (
              <span className="rounded-full border border-border-strong px-2 py-0.5 text-caption text-secondary">
                Progress
              </span>
            ) : null}
            <span className="flex items-center gap-3">
              <span className="tabular-nums">
                {formatMoney(q.total, q.currency, locale)}
                {q.lifecycle === 'issued' && q.balance !== q.total ? (
                  <span className="text-label text-secondary">
                    {' '}
                    · {formatMoney(q.balance, q.currency, locale)} due
                  </span>
                ) : null}
              </span>
              <InvoiceStatusBadge status={q.status} />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
