import Link from 'next/link';
import { FileText } from 'lucide-react';
import type { QuoteSummary } from '@fsm/contracts';
import { EmptyState } from '@fsm/design-system';
import { formatMoney } from '@/components/ui';
import { apiGet } from '@/lib/api';
import { QuoteStatusBadge } from './status';

/** Quotes of one customer or request, for profile tabs and the request page. */
export async function LinkedQuotes({
  organizationId,
  locale,
  filter,
  emptyText,
}: {
  organizationId: string;
  locale: string;
  filter: { customerId: string } | { requestId: string };
  emptyText: string;
}) {
  const query = new URLSearchParams({ ...filter, status: 'all', limit: '50' });
  const { body } = await apiGet<{ data: QuoteSummary[] }>(`/quotes?${query}`, organizationId);
  if (!body)
    return (
      <p role="alert" className="text-danger">
        Quotes could not be loaded.
      </p>
    );
  if (body.data.length === 0) {
    return (
      <EmptyState icon={<FileText className="size-8" />} title="No quotes yet">
        {emptyText}
      </EmptyState>
    );
  }
  return (
    <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
      {body.data.map((q) => (
        <li
          key={q.id}
          data-testid="linked-quote"
          className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
        >
          <Link href={`/app/quotes/${q.id}`} className="font-medium text-brand hover:underline">
            {q.number} · {q.title}
          </Link>
          <span className="flex items-center gap-3">
            <span className="tabular-nums">{formatMoney(q.total, q.currency, locale)}</span>
            <QuoteStatusBadge status={q.status} />
          </span>
        </li>
      ))}
    </ul>
  );
}
