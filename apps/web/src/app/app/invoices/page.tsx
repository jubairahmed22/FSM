import type { Metadata } from 'next';
import Link from 'next/link';
import { Plus, Receipt, ShieldAlert } from 'lucide-react';
import type { InvoiceSummary } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { formatMoney, primaryButton, secondaryButton, textLink } from '@/components/ui';
import { INVOICE_STATUS_LABELS, InvoiceStatusBadge } from './status';

export const metadata: Metadata = { title: 'Invoices' };

type Search = { q?: string; status?: string; cursor?: string };

const TABS = [
  'open',
  'outstanding',
  'overdue',
  'draft',
  'partially_paid',
  'paid',
  'void',
  'all',
] as const;

const TAB_LABELS: Record<(typeof TABS)[number], string> = {
  ...INVOICE_STATUS_LABELS,
  open: 'Open',
  outstanding: 'Outstanding',
  all: 'All',
};

function href(search: Search, extra: Partial<Search>) {
  const params = new URLSearchParams();
  for (const key of ['q', 'status', 'cursor'] as const) {
    const value = key in extra ? extra[key] : search[key];
    if (value) params.set(key, value);
  }
  const q = params.toString();
  return `/app/invoices${q ? `?${q}` : ''}`;
}

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireMe('/app/invoices');
  const organization = await requireActiveOrganization(me);
  const permissions = new Set(organization.membership.permissions);
  if (!permissions.has('invoice.read')) {
    return (
      <>
        <PageHeader title="Invoices" />
        <EmptyState
          icon={<ShieldAlert className="size-8" />}
          title="You do not have access to invoices"
        >
          Ask an owner or admin if you need to see invoices.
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
  const list = await apiGet<{ data: InvoiceSummary[]; nextCursor: string | null }>(
    `/invoices?${query}`,
    organization.id,
  );
  const date = (iso: string) =>
    new Intl.DateTimeFormat(organization.locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(
      new Date(`${iso}T00:00:00Z`),
    );

  return (
    <>
      <PageHeader
        title="Invoices"
        description="Bills for finished work and the payments against them."
        actions={
          permissions.has('invoice.create') ? (
            <Link href="/app/invoices/new" className={primaryButton}>
              <Plus aria-hidden="true" className="size-4" />
              New invoice
            </Link>
          ) : null
        }
      />
      <nav aria-label="Invoice status" className="mb-4 overflow-x-auto">
        <ul className="flex gap-1 border-b border-border">
          {TABS.map((tab) => (
            <li key={tab}>
              <Link
                href={href(search, { status: tab === 'open' ? undefined : tab, cursor: undefined })}
                aria-current={status === tab ? 'page' : undefined}
                className="-mb-px inline-flex h-10 items-center whitespace-nowrap border-b-2 border-transparent px-3 text-label font-medium text-secondary hover:text-primary aria-[current=page]:border-brand aria-[current=page]:text-primary"
              >
                {TAB_LABELS[tab]}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <form
        role="search"
        aria-label="Invoices"
        action="/app/invoices"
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
          Invoices could not be loaded. Reload to try again.
        </p>
      ) : list.body.data.length === 0 ? (
        <EmptyState
          icon={<Receipt className="size-8" />}
          title={search.q || status !== 'open' ? 'No invoices match' : 'No open invoices'}
        >
          {search.q || status !== 'open'
            ? 'Try another status or clear the search.'
            : 'Invoice a job from its page, or use the New invoice button.'}
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full text-left text-body">
            <caption className="sr-only">Invoices</caption>
            <thead className="text-label text-secondary">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Invoice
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
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Balance
                </th>
                <th scope="col" className="hidden px-4 py-2 font-medium sm:table-cell">
                  Due
                </th>
              </tr>
            </thead>
            <tbody>
              {list.body.data.map((q) => (
                <tr
                  key={q.id}
                  data-testid="invoice-row"
                  className="border-t border-border hover:bg-surface-muted"
                >
                  <td className="px-4 py-2">
                    <Link
                      href={`/app/invoices/${q.id}`}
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
                    <InvoiceStatusBadge status={q.status} />
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">
                    {formatMoney(q.total, q.currency, organization.locale)}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">
                    {q.lifecycle === 'issued'
                      ? formatMoney(q.balance, q.currency, organization.locale)
                      : '—'}
                  </td>
                  <td className="hidden px-4 py-2 text-label sm:table-cell">
                    <time dateTime={q.dueDate}>{date(q.dueDate)}</time>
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
