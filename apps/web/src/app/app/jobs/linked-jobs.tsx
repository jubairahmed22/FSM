import Link from 'next/link';
import { Briefcase } from 'lucide-react';
import type { JobSummary } from '@fsm/contracts';
import type { DisplayFormat } from '@fsm/domain';
import { EmptyState } from '@fsm/design-system';
import { apiGet } from '@/lib/api';
import { formatWindow, JobStatusBadge } from './status';

/** Jobs of one customer, request or quote. */
export async function LinkedJobs({
  organizationId,
  format,
  filter,
  emptyText,
}: {
  organizationId: string;
  /** The organization's language, zone and formats. */
  format: DisplayFormat;
  filter: { customerId: string } | { requestId: string } | { quoteId: string };
  emptyText: string;
}) {
  const query = new URLSearchParams({ ...filter, status: 'all', limit: '50' });
  const { body } = await apiGet<{ data: JobSummary[] }>(`/jobs?${query}`, organizationId);
  if (!body)
    return (
      <p role="alert" className="text-danger">
        Jobs could not be loaded.
      </p>
    );
  if (body.data.length === 0) {
    return (
      <EmptyState icon={<Briefcase className="size-8" />} title="No jobs yet">
        {emptyText}
      </EmptyState>
    );
  }
  return (
    <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
      {body.data.map((j) => (
        <li
          key={j.id}
          data-testid="linked-job"
          className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
        >
          <Link href={`/app/jobs/${j.id}`} className="font-medium text-brand hover:underline">
            {j.number} · {j.title}
          </Link>
          <span className="flex items-center gap-3 text-label">
            {j.nextVisit ? (
              <span>
                {formatWindow(format, j.nextVisit, j.nextVisit.timezone !== format.timeZone)}
              </span>
            ) : null}
            <JobStatusBadge status={j.status} />
          </span>
        </li>
      ))}
    </ul>
  );
}
