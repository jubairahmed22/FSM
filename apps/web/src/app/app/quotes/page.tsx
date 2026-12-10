import type { Metadata } from 'next';
import Link from 'next/link';
import { FileText, Plus, ShieldAlert } from 'lucide-react';
import type { QuoteSummary } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { formatMoney, primaryButton, secondaryButton, textLink } from '@/components/ui';
import { QUOTE_STATUS_LABELS, QuoteStatusBadge } from './status';

export const metadata: Metadata = { title: 'Quotes' };

type Search = { q?: string; status?: string; cursor?: string };

const TABS = [
  'open',
  'draft',
  'sent',
  'changes_requested',
  'approved',
  'converted',
  'declined',
  'expired',
  'voided',
  'all',
] as const;

function href(search: Search, extra: Partial<Search>) {
  const params = new URLSearchParams();
  for (const key of ['q', 'status', 'cursor'] as const) {
    const value = key in extra ? extra[key] : search[key];
    if (value) params.set(key, value);
  }
  const q = params.toString();
  return `/app/quotes${q ? `?${q}` : ''}`;
}

export default async function QuotesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireMe('/app/quotes');
  const organization = await requireActiveOrganization(me);
  const permissions = new Set(organization.membership.permissions);
  if (!permissions.has('quote.read')) {
    return (
      <>
        <PageHeader title="Quotes" />
        <EmptyState
          icon={<ShieldAlert className="size-8" />}
          title="You do not have access to quotes"
        >
          Ask an owner or admin if you need to see quotes.
        </EmptyState>
      </>
    );
  }
  const search = await searchParams;
  const status = search.status ?? 'open';
  const query = new URLSearchParams({ limit: '25', status });
  for (const key of ['q', 'cursor'] as const) {
    if (search[key]) query.set(key, search[key]!);
  }
  const list = await apiGet<{ data: QuoteSummary[]; nextCursor: string | null }>(
    `/quotes?${query}`,
    organization.id,
  );
  const date = (iso: string) =>
    new Intl.DateTimeFormat(organization.locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(
      new Date(`${iso}T00:00:00Z`),
    );

  return (
    <>
      <PageHeader
        title="Quotes"
        description="Estimates for customers to approve."
        actions={
          permissions.has('quote.create') ? (
            <Link href="/app/quotes/new" className={primaryButton}>
              <Plus aria-hidden="true" className="size-4" />
              New quote
            </Link>
          ) : null
        }
      />
      <nav aria-label="Quote status" className="mb-4 overflow-x-auto">
        <ul className="flex gap-1 border-b border-border">
          {TABS.map((tab) => (
            <li key={tab}>
              <Link
                href={href(search, { status: tab === 'open' ? undefined : tab, cursor: undefined })}
                aria-current={status === tab ? 'page' : undefined}
                className="-mb-px inline-flex h-10 items-center whitespace-nowrap border-b-2 border-transparent px-3 text-label font-medium text-secondary hover:text-primary aria-[current=page]:border-brand aria-[current=page]:text-primary"
              >
                {tab === 'open' ? 'Open' : tab === 'all' ? 'All' : QUOTE_STATUS_LABELS[tab]}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <form
        role="search"
        aria-label="Quotes"
        action="/app/quotes"
        className="mb-4 flex flex-wrap items-end gap-3"
      >
        {status !== 'open' ? <input type="hidden" name="status" value={status} /> : null}
        <label className="flex min-w-56 flex-1 flex-col gap-1 text-label font-medium">
          Search
          <input
            type="search"
            name="q"
            defaultValue={search.q}
            placeholder="Number, title or customer"
            className="h-10 rounded-md border border-border-strong bg-surface px-3 text-body font-normal"
          />
        </label>
        <button type="submit" className={secondaryButton}>
          Search
        </button>
        {search.q ? (
          <Link
            href={href({ status: search.status }, {})}
            className={`h-10 content-center ${textLink}`}
          >
            Clear search
          </Link>
        ) : null}
      </form>

      {!list.body ? (
        <p role="alert" className="text-danger">
          Quotes could not be loaded. Reload to try again.
        </p>
      ) : list.body.data.length === 0 ? (
        <EmptyState
          icon={<FileText className="size-8" />}
          title={search.q || status !== 'open' ? 'No quotes match' : 'No open quotes'}
        >
          {search.q || status !== 'open'
            ? 'Try another status or clear the search.'
            : 'Create a quote from a request, a customer or the New quote button.'}
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full text-left text-body">
            <caption className="sr-only">Quotes</caption>
            <thead className="text-label text-secondary">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Quote
                </th>
                <th scope="col" className="hidden px-4 py-2 font-medium md:table-cell">
                  Customer
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Status
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Total
                </th>
                <th scope="col" className="hidden px-4 py-2 font-medium sm:table-cell">
                  Expires
                </th>
              </tr>
            </thead>
            <tbody>
              {list.body.data.map((q) => (
                <tr
                  key={q.id}
                  data-testid="quote-row"
                  className="border-t border-border hover:bg-surface-muted"
                >
                  <td className="px-4 py-2">
                    <Link
                      href={`/app/quotes/${q.id}`}
                      className="font-medium text-brand hover:underline"
                    >
                      <span className="tabular-nums">{q.number}</span> · {q.title}
                    </Link>
                    <span className="block text-label text-secondary md:hidden">
                      {q.customer.name}
                    </span>
                  </td>
                  <td className="hidden px-4 py-2 md:table-cell">
                    <Link href={`/app/customers/${q.customer.id}`} className="hover:underline">
                      {q.customer.name}
                    </Link>
                  </td>
                  <td className="px-4 py-2">
                    <QuoteStatusBadge status={q.status} />
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">
                    {formatMoney(q.total, q.currency, organization.locale)}
                  </td>
                  <td className="hidden px-4 py-2 text-label sm:table-cell">
                    <time dateTime={q.expiryDate}>{date(q.expiryDate)}</time>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <nav aria-label="Pagination" className="mt-4 flex gap-4">
        {search.cursor ? (
          <Link href={href(search, { cursor: undefined })} className={textLink}>
            First page
          </Link>
        ) : null}
        {list.body?.nextCursor ? (
          <Link href={href(search, { cursor: list.body.nextCursor })} className={textLink}>
            Next page
          </Link>
        ) : null}
      </nav>
    </>
  );
}
