import type { Metadata } from 'next';
import Link from 'next/link';
import { Building2, Download, Plus, ShieldAlert, Upload, User, Users } from 'lucide-react';
import type { CustomerSummary } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';

export const metadata: Metadata = { title: 'Customers' };

type Search = {
  q?: string;
  status?: string;
  type?: string;
  tag?: string;
  sort?: string;
  cursor?: string;
};

const FILTER_KEYS = ['q', 'status', 'type', 'tag', 'sort'] as const;

function withParams(base: Search, extra: Partial<Search>) {
  const params = new URLSearchParams();
  for (const key of [...FILTER_KEYS, 'cursor'] as const) {
    const value = key in extra ? extra[key] : base[key];
    if (value) params.set(key, value);
  }
  const query = params.toString();
  return query ? `?${query}` : '';
}

const primaryButton =
  'inline-flex h-10 items-center gap-2 rounded-md bg-brand px-4 font-medium text-brand-contrast hover:bg-brand-hover';
const secondaryButton =
  'inline-flex h-10 items-center gap-2 rounded-md border border-border bg-surface px-4 font-medium hover:bg-surface-muted';

export default async function CustomersPage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireMe('/app/customers');
  const organization = await requireActiveOrganization(me);
  const permissions = new Set(organization.membership.permissions);
  if (!permissions.has('customer.read')) {
    return (
      <>
        <PageHeader title="Customers" />
        <EmptyState
          icon={<ShieldAlert className="size-8" />}
          title="You do not have access to customers"
        >
          Customer details for your assigned jobs appear on each job.
        </EmptyState>
      </>
    );
  }

  const search = await searchParams;
  const query = new URLSearchParams({ limit: '25' });
  for (const key of [...FILTER_KEYS, 'cursor'] as const) {
    if (search[key]) query.set(key, search[key]!);
  }
  const { status, body } = await apiGet<{ data: CustomerSummary[]; nextCursor: string | null }>(
    `/customers?${query}`,
    organization.id,
  );
  const filtered = FILTER_KEYS.some((k) => k !== 'sort' && search[k]);

  return (
    <>
      <PageHeader
        title="Customers"
        description="People and businesses you work for, with their contacts and service locations."
        actions={
          <>
            {permissions.has('data.export') ? (
              <a
                href={`/app/customers/export${withParams(search, { cursor: undefined })}`}
                className={secondaryButton}
              >
                <Download aria-hidden="true" className="size-4" />
                Export CSV
              </a>
            ) : null}
            {permissions.has('customer.create') ? (
              <Link href="/app/customers/import" className={secondaryButton}>
                <Upload aria-hidden="true" className="size-4" />
                Import CSV
              </Link>
            ) : null}
            {permissions.has('customer.create') ? (
              <Link href="/app/customers/new" className={primaryButton}>
                <Plus aria-hidden="true" className="size-4" />
                New customer
              </Link>
            ) : null}
          </>
        }
      />

      <form
        role="search"
        aria-label="Customers"
        action="/app/customers"
        className="mb-4 flex flex-wrap items-end gap-3"
      >
        <label className="flex min-w-56 flex-1 flex-col gap-1 text-label font-medium">
          Search
          <input
            type="search"
            name="q"
            defaultValue={search.q}
            placeholder="Name, email or phone"
            className="h-10 rounded-md border border-border-strong bg-surface px-3 text-body font-normal"
          />
        </label>
        <label className="flex flex-col gap-1 text-label font-medium">
          Status
          <select
            name="status"
            defaultValue={search.status ?? 'active'}
            className="h-10 rounded-md border border-border-strong bg-surface px-2 text-body font-normal"
          >
            <option value="active">Active</option>
            <option value="archived">Archived</option>
            <option value="all">All</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-label font-medium">
          Type
          <select
            name="type"
            defaultValue={search.type ?? ''}
            className="h-10 rounded-md border border-border-strong bg-surface px-2 text-body font-normal"
          >
            <option value="">Any</option>
            <option value="individual">Individual</option>
            <option value="business">Business</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-label font-medium">
          Tag
          <input
            name="tag"
            defaultValue={search.tag}
            className="h-10 w-32 rounded-md border border-border-strong bg-surface px-3 text-body font-normal"
          />
        </label>
        <label className="flex flex-col gap-1 text-label font-medium">
          Sort
          <select
            name="sort"
            defaultValue={search.sort ?? 'name'}
            className="h-10 rounded-md border border-border-strong bg-surface px-2 text-body font-normal"
          >
            <option value="name">Name A–Z</option>
            <option value="-name">Name Z–A</option>
            <option value="-created">Newest first</option>
            <option value="created">Oldest first</option>
          </select>
        </label>
        <button type="submit" className={secondaryButton}>
          Apply
        </button>
        {filtered ? (
          <Link
            href="/app/customers"
            className="h-10 content-center text-label font-medium text-brand underline"
          >
            Clear filters
          </Link>
        ) : null}
      </form>

      {!body ? (
        <p role="alert" className="text-danger">
          {status === 422
            ? 'Those filters are not valid.'
            : 'Customers could not be loaded. Reload to try again.'}
        </p>
      ) : body.data.length === 0 ? (
        <EmptyState
          icon={<Users className="size-8" />}
          title={filtered ? 'No customers match' : 'No customers yet'}
        >
          {filtered
            ? 'Try a different search or clear the filters.'
            : 'Add your first customer to start creating requests, quotes and jobs.'}
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full text-left text-body">
            <caption className="sr-only">Customers</caption>
            <thead className="text-label text-secondary">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Name
                </th>
                <th scope="col" className="hidden px-4 py-2 font-medium md:table-cell">
                  Contact
                </th>
                <th scope="col" className="hidden px-4 py-2 font-medium sm:table-cell">
                  City
                </th>
                <th scope="col" className="hidden px-4 py-2 font-medium lg:table-cell">
                  Tags
                </th>
              </tr>
            </thead>
            <tbody>
              {body.data.map((c) => (
                <tr
                  key={c.id}
                  data-testid="customer-row"
                  className="border-t border-border hover:bg-surface-muted"
                >
                  <td className="px-4 py-2">
                    <Link
                      href={`/app/customers/${c.id}`}
                      className="inline-flex items-center gap-2 font-medium text-brand hover:underline"
                    >
                      {c.customerType === 'business' ? (
                        <Building2 aria-label="Business" className="size-4 shrink-0" />
                      ) : (
                        <User aria-label="Individual" className="size-4 shrink-0" />
                      )}
                      {c.displayName}
                    </Link>
                    {c.status === 'archived' ? (
                      <span className="ml-2 text-caption text-secondary">(archived)</span>
                    ) : null}
                    <span className="block text-label text-secondary md:hidden">
                      {c.email ?? c.phone}
                    </span>
                  </td>
                  <td className="hidden px-4 py-2 text-label md:table-cell">
                    <span className="block">{c.email}</span>
                    <span className="block text-secondary">{c.phone}</span>
                  </td>
                  <td className="hidden px-4 py-2 sm:table-cell">{c.primaryCity}</td>
                  <td className="hidden px-4 py-2 lg:table-cell">
                    <ul className="flex flex-wrap gap-1">
                      {c.tags.map((t) => (
                        <li
                          key={t}
                          className="rounded-sm border border-border bg-surface px-1.5 text-caption"
                        >
                          {t}
                        </li>
                      ))}
                    </ul>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <nav aria-label="Pagination" className="mt-4 flex gap-4">
        {search.cursor ? (
          <Link
            href={`/app/customers${withParams(search, { cursor: undefined })}`}
            className="text-label font-medium text-brand underline"
          >
            First page
          </Link>
        ) : null}
        {body?.nextCursor ? (
          <Link
            href={`/app/customers${withParams(search, { cursor: body.nextCursor })}`}
            className="text-label font-medium text-brand underline"
          >
            Next page
          </Link>
        ) : null}
      </nav>
    </>
  );
}
