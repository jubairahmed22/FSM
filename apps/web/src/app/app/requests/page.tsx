import type { Metadata } from 'next';
import Link from 'next/link';
import { ClipboardList, Plus, ShieldAlert } from 'lucide-react';
import type { RequestCounts, RequestSummary } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { filterControl, primaryButton, secondaryButton, textLink } from '@/components/ui';
import {
  FollowUpOverdueBadge,
  REQUEST_SOURCE_LABELS,
  REQUEST_STATUS_LABELS,
  RequestStatusBadge,
} from './status';
import { formatterFor } from '@/lib/format';

export const metadata: Metadata = { title: 'Requests' };

type Search = {
  q?: string;
  status?: string;
  assignee?: string;
  source?: string;
  followUp?: string;
  cursor?: string;
};
const FILTERS = ['q', 'assignee', 'source', 'followUp'] as const;

const TABS = [
  'open',
  'new',
  'contacted',
  'qualified',
  'quoted',
  'converted',
  'declined',
  'closed',
  'all',
] as const;

function href(search: Search, extra: Partial<Search>) {
  const params = new URLSearchParams();
  for (const key of ['status', ...FILTERS, 'cursor'] as const) {
    const value = key in extra ? extra[key] : search[key];
    if (value) params.set(key, value);
  }
  const q = params.toString();
  return `/app/requests${q ? `?${q}` : ''}`;
}

export default async function RequestsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireMe('/app/requests');
  const organization = await requireActiveOrganization(me);
  const permissions = new Set(organization.membership.permissions);
  if (!permissions.has('request.read')) {
    return (
      <>
        <PageHeader title="Requests" />
        <EmptyState
          icon={<ShieldAlert className="size-8" />}
          title="You do not have access to requests"
        >
          Ask an owner or admin if you need to see incoming work.
        </EmptyState>
      </>
    );
  }
  const search = await searchParams;
  const status = search.status ?? 'open';
  const query = new URLSearchParams({ limit: '25', status });
  for (const key of [...FILTERS, 'cursor'] as const) {
    if (search[key]) query.set(key, search[key]!);
  }
  const [list, counts] = await Promise.all([
    apiGet<{ data: RequestSummary[]; nextCursor: string | null }>(
      `/requests?${query}`,
      organization.id,
    ),
    apiGet<RequestCounts>('/requests/counts', organization.id),
  ]);
  const countFor = (tab: (typeof TABS)[number]) =>
    !counts.body
      ? null
      : tab === 'open'
        ? counts.body.open
        : tab === 'all'
          ? Object.values(counts.body.byStatus).reduce((a, b) => a + b, 0)
          : counts.body.byStatus[tab];
  const filtered = FILTERS.some((key) => search[key]);

  return (
    <>
      <PageHeader
        title="Requests"
        description="Incoming work to triage, quote or schedule."
        actions={
          permissions.has('request.create') ? (
            <Link href="/app/requests/new" className={primaryButton}>
              <Plus aria-hidden="true" className="size-4" />
              New request
            </Link>
          ) : null
        }
      />
      {counts.body ? (
        <p className="mb-3 text-label text-secondary" data-testid="request-counts">
          {counts.body.open} open · {counts.body.unassignedOpen} unassigned
          {counts.body.followUpsOverdue > 0 ? (
            <>
              {' · '}
              <Link href={href({}, { followUp: 'overdue' })} className={textLink}>
                {counts.body.followUpsOverdue} follow-ups overdue
              </Link>
            </>
          ) : null}
        </p>
      ) : null}
      <nav aria-label="Request status" className="mb-4 overflow-x-auto">
        <ul className="flex gap-1 border-b border-border">
          {TABS.map((tab) => (
            <li key={tab}>
              <Link
                href={href(search, { status: tab === 'open' ? undefined : tab, cursor: undefined })}
                aria-current={status === tab ? 'page' : undefined}
                className="-mb-px inline-flex h-10 items-center gap-1.5 whitespace-nowrap border-b-2 border-transparent px-3 text-label font-medium text-secondary hover:text-primary aria-[current=page]:border-brand aria-[current=page]:text-primary"
              >
                {tab === 'open' ? 'Open' : tab === 'all' ? 'All' : REQUEST_STATUS_LABELS[tab]}
                <span className="rounded-full bg-surface-muted px-1.5 text-caption">
                  {countFor(tab) ?? '–'}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <form
        role="search"
        aria-label="Requests"
        action="/app/requests"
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
        <label className="flex flex-col gap-1 text-label font-medium">
          Assigned to
          <select name="assignee" defaultValue={search.assignee ?? ''} className={filterControl}>
            <option value="">Anyone</option>
            <option value="me">Me</option>
            <option value="unassigned">Unassigned</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-label font-medium">
          Source
          <select name="source" defaultValue={search.source ?? ''} className={filterControl}>
            <option value="">Any source</option>
            {Object.entries(REQUEST_SOURCE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-label font-medium">
          Follow-up
          <select name="followUp" defaultValue={search.followUp ?? ''} className={filterControl}>
            <option value="">Any</option>
            <option value="due">Due today or earlier</option>
            <option value="overdue">Overdue</option>
          </select>
        </label>
        <button type="submit" className={secondaryButton}>
          Apply
        </button>
        {filtered ? (
          <Link
            href={href({ status: search.status }, {})}
            className={`h-10 content-center ${textLink}`}
          >
            Clear filters
          </Link>
        ) : null}
      </form>

      {!list.body ? (
        <p role="alert" className="text-danger">
          {list.status === 422
            ? 'Those filters are not valid.'
            : 'Requests could not be loaded. Reload to try again.'}
        </p>
      ) : list.body.data.length === 0 ? (
        <EmptyState
          icon={<ClipboardList className="size-8" />}
          title={filtered || status !== 'open' ? 'No requests match' : 'No open requests'}
        >
          {filtered || status !== 'open'
            ? 'Try another status or clear the filters.'
            : 'New enquiries from phone, email or your website appear here.'}
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full text-left text-body">
            <caption className="sr-only">Requests</caption>
            <thead className="text-label text-secondary">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Request
                </th>
                <th scope="col" className="hidden px-4 py-2 font-medium md:table-cell">
                  Customer
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Status
                </th>
                <th scope="col" className="hidden px-4 py-2 font-medium lg:table-cell">
                  Assigned to
                </th>
                <th scope="col" className="hidden px-4 py-2 font-medium sm:table-cell">
                  Received
                </th>
              </tr>
            </thead>
            <tbody>
              {list.body.data.map((r) => (
                <tr
                  key={r.id}
                  data-testid="request-row"
                  className="border-t border-border hover:bg-surface-muted"
                >
                  <td className="px-4 py-2">
                    <Link
                      href={`/app/requests/${r.id}`}
                      className="font-medium text-brand hover:underline"
                    >
                      <span className="tabular-nums">{r.number}</span> · {r.title}
                    </Link>
                    <span className="block text-label text-secondary md:hidden">
                      {r.customer.name}
                    </span>
                  </td>
                  <td className="hidden px-4 py-2 md:table-cell">
                    <Link href={`/app/customers/${r.customer.id}`} className="hover:underline">
                      {r.customer.name}
                    </Link>
                  </td>
                  <td className="px-4 py-2">
                    <span className="flex flex-wrap gap-1">
                      <RequestStatusBadge status={r.status} />
                      {r.followUpOverdue ? <FollowUpOverdueBadge /> : null}
                    </span>
                  </td>
                  <td className="hidden px-4 py-2 text-label lg:table-cell">
                    {r.assignee?.name ?? <span className="text-secondary">Unassigned</span>}
                  </td>
                  <td className="hidden px-4 py-2 text-label sm:table-cell">
                    <time dateTime={r.createdAt}>
                      {formatterFor(organization).date(r.createdAt)}
                    </time>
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
