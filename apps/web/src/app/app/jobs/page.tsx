import type { Metadata } from 'next';
import Link from 'next/link';
import { Briefcase, Plus, ShieldAlert } from 'lucide-react';
import type { JobCustomStatus, JobSummary } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { primaryButton, secondaryButton, textLink } from '@/components/ui';
import { formatWindow, JOB_STATUS_LABELS, JobStatusBadge, PRIORITY_LABELS } from './status';
import { displayFormatOf } from '@/lib/format';

export const metadata: Metadata = { title: 'Jobs' };

type Search = { q?: string; status?: string; stage?: string; cursor?: string };

const TABS = [
  'open',
  'draft',
  'ready',
  'scheduled',
  'in_progress',
  'on_hold',
  'completed',
  'cancelled',
  'all',
] as const;

function href(search: Search, extra: Partial<Search>) {
  const params = new URLSearchParams();
  for (const key of ['q', 'status', 'stage', 'cursor'] as const) {
    const value = key in extra ? extra[key] : search[key];
    if (value) params.set(key, value);
  }
  const q = params.toString();
  return `/app/jobs${q ? `?${q}` : ''}`;
}

export default async function JobsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireMe('/app/jobs');
  const organization = await requireActiveOrganization(me);
  const permissions = new Set(organization.membership.permissions);
  const assignedOnly = !permissions.has('job.read');
  if (assignedOnly && !permissions.has('job.read_assigned')) {
    return (
      <>
        <PageHeader title="Jobs" />
        <EmptyState
          icon={<ShieldAlert className="size-8" />}
          title="You do not have access to jobs"
        >
          Ask an owner or admin if you need to see jobs.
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
  // CFG-002: custom statuses are a filter within the fixed status tabs.
  if (search.stage && /^[0-9a-f-]{36}$/.test(search.stage))
    query.set('customStatusId', search.stage);
  const [list, stages] = await Promise.all([
    apiGet<{ data: JobSummary[]; nextCursor: string | null }>(`/jobs?${query}`, organization.id),
    apiGet<{ data: JobCustomStatus[] }>('/job-statuses', organization.id),
  ]);
  const stageOptions = (stages.body?.data ?? []).filter(
    (s) =>
      (!s.archived || s.id === search.stage) &&
      (status === 'open' || status === 'all' || s.baseStatus === status),
  );

  return (
    <>
      <PageHeader
        title="Jobs"
        description={
          assignedOnly ? 'Jobs you are assigned to.' : 'Work to schedule, carry out and invoice.'
        }
        actions={
          permissions.has('job.create') ? (
            <Link href="/app/jobs/new" className={primaryButton}>
              <Plus aria-hidden="true" className="size-4" />
              New job
            </Link>
          ) : null
        }
      />
      <nav aria-label="Job status" className="mb-4 overflow-x-auto">
        <ul className="flex gap-1 border-b border-border">
          {TABS.map((tab) => (
            <li key={tab}>
              <Link
                href={href(search, { status: tab === 'open' ? undefined : tab, cursor: undefined })}
                aria-current={status === tab ? 'page' : undefined}
                className="-mb-px inline-flex h-10 items-center whitespace-nowrap border-b-2 border-transparent px-3 text-label font-medium text-secondary hover:text-primary aria-[current=page]:border-brand aria-[current=page]:text-primary"
              >
                {tab === 'open' ? 'Open' : tab === 'all' ? 'All' : JOB_STATUS_LABELS[tab]}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <form
        role="search"
        aria-label="Jobs"
        action="/app/jobs"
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
        {stageOptions.length > 0 ? (
          <label className="flex flex-col gap-1 text-label font-medium">
            Stage
            <select
              name="stage"
              defaultValue={search.stage ?? ''}
              className="h-10 rounded-md border border-border-strong bg-surface px-2 text-body font-normal"
            >
              <option value="">Any</option>
              {stageOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({JOB_STATUS_LABELS[s.baseStatus]})
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <button type="submit" className={secondaryButton}>
          Search
        </button>
        {search.q || search.stage ? (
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
          Jobs could not be loaded. Reload to try again.
        </p>
      ) : list.body.data.length === 0 ? (
        <EmptyState
          icon={<Briefcase className="size-8" />}
          title={search.q || search.stage || status !== 'open' ? 'No jobs match' : 'No open jobs'}
        >
          {search.q || status !== 'open'
            ? 'Try another status or clear the search.'
            : assignedOnly
              ? 'Jobs appear here when you are assigned to a visit.'
              : 'Create a job from an approved quote, a request or the New job button.'}
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full text-left text-body">
            <caption className="sr-only">Jobs</caption>
            <thead className="text-label text-secondary">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Job
                </th>
                <th scope="col" className="hidden px-4 py-2 font-medium md:table-cell">
                  Customer
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Status
                </th>
                <th scope="col" className="hidden px-4 py-2 font-medium sm:table-cell">
                  Next visit
                </th>
                <th scope="col" className="hidden px-4 py-2 font-medium lg:table-cell">
                  Priority
                </th>
              </tr>
            </thead>
            <tbody>
              {list.body.data.map((j) => (
                <tr
                  key={j.id}
                  data-testid="job-row"
                  className="border-t border-border hover:bg-surface-muted"
                >
                  <td className="px-4 py-2">
                    <Link
                      href={`/app/jobs/${j.id}`}
                      className="font-medium text-brand hover:underline"
                    >
                      <span className="tabular-nums">{j.number}</span> · {j.title}
                    </Link>
                    <span className="block text-label text-secondary md:hidden">
                      {j.customer.name}
                    </span>
                  </td>
                  <td className="hidden px-4 py-2 md:table-cell">
                    <Link href={`/app/customers/${j.customer.id}`} className="hover:underline">
                      {j.customer.name}
                    </Link>
                  </td>
                  <td className="px-4 py-2">
                    <JobStatusBadge status={j.status} />
                    {j.customStatus ? (
                      <span
                        data-testid="job-row-custom-status"
                        className="mt-1 block text-label text-secondary"
                      >
                        {j.customStatus.name}
                      </span>
                    ) : null}
                  </td>
                  <td className="hidden px-4 py-2 text-label sm:table-cell">
                    {j.nextVisit ? (
                      <time dateTime={j.nextVisit.startAt}>
                        {formatWindow(
                          displayFormatOf(organization),
                          j.nextVisit,
                          j.nextVisit.timezone !== organization.timezone,
                        )}
                      </time>
                    ) : (
                      <span className="text-secondary">Not booked</span>
                    )}
                  </td>
                  <td className="hidden px-4 py-2 text-label lg:table-cell">
                    {PRIORITY_LABELS[j.priority]}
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
