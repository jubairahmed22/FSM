import type { Metadata } from 'next';
import Link from 'next/link';
import { CalendarCheck } from 'lucide-react';
import type { Branch, DocumentationVisits, Member } from '@fsm/contracts';
import { EmptyState } from '@fsm/design-system';
import { textLink } from '@/components/ui';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { formatterFor } from '@/lib/format';
import {
  cellClass,
  headClass,
  NoReportAccess,
  ReportFailed,
  tableClass,
  type Search,
} from '../../shared';
import { docQuery, DocumentationFilters } from '../shared';

export const metadata: Metadata = { title: 'Completed visits' };

const ACTION = '/app/insights/documentation/visits';

/** VIS-027 drill-down: completed visits, optionally only those with no photo or video. */
export default async function DocumentationVisitsPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const me = await requireMe(ACTION);
  const organization = await requireActiveOrganization(me);
  const permissions = organization.membership.permissions;
  if (!permissions.includes('reports.view') || !permissions.includes('project.read')) {
    return <NoReportAccess what="the documentation dashboard" />;
  }
  const search = await searchParams;
  const withoutMedia = search.withoutMedia === 'true';
  const query = docQuery(search, { withoutMedia: String(withoutMedia) });
  const [list, branches, members] = await Promise.all([
    apiGet<DocumentationVisits>(`/insights/documentation/visits?${query}`, organization.id),
    apiGet<{ data: Branch[] }>('/branches', organization.id),
    permissions.includes('users.read')
      ? apiGet<{ data: Member[] }>('/members', organization.id)
      : Promise.resolve({ status: 200, body: { data: [] as Member[] } }),
  ]);
  const when = formatterFor(organization);
  const body = list.body;

  return (
    <>
      <Link href={`/app/insights/documentation?${docQuery(search)}`} className={textLink}>
        Back to documentation
      </Link>
      <DocumentationFilters
        action={ACTION}
        search={search}
        branches={branches.body?.data ?? []}
        members={members.body?.data ?? []}
      />
      <nav aria-label="Which visits" className="flex gap-3 text-label">
        <Link
          href={`${ACTION}?${docQuery(search)}`}
          aria-current={withoutMedia ? undefined : 'page'}
          className={withoutMedia ? textLink : 'font-semibold'}
        >
          Every completed visit
        </Link>
        <Link
          href={`${ACTION}?${docQuery(search, { withoutMedia: 'true' })}`}
          aria-current={withoutMedia ? 'page' : undefined}
          className={withoutMedia ? 'font-semibold' : textLink}
        >
          Only those without photos
        </Link>
      </nav>
      {!body ? (
        <ReportFailed status={list.status} />
      ) : (
        <>
          <p role="status" className="text-body" data-testid="report-summary">
            <strong>
              {body.total.toLocaleString()} completed visit{body.total === 1 ? '' : 's'}
              {withoutMedia ? ' without photos' : ''}
            </strong>{' '}
            from {body.range.from} to {body.range.to}
            {body.truncated ? (
              <span className="block text-label text-secondary">
                Showing the first {body.rows.length}. Narrow the dates to see the rest.
              </span>
            ) : null}
          </p>
          {body.rows.length === 0 ? (
            <EmptyState icon={<CalendarCheck className="size-8" />} title="No visits match">
              {withoutMedia
                ? 'Every completed visit in these dates has a photo or video.'
                : 'Try other dates or filters.'}
            </EmptyState>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border bg-surface">
              <table className={tableClass}>
                <caption className="sr-only">Completed visits, newest first</caption>
                <thead className="text-label text-secondary">
                  <tr>
                    <th scope="col" className={headClass}>
                      Completed
                    </th>
                    <th scope="col" className={headClass}>
                      Job
                    </th>
                    <th scope="col" className={headClass}>
                      Assigned
                    </th>
                    <th scope="col" className={`${headClass} text-right`}>
                      Photos and videos
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {body.rows.map((r) => (
                    <tr key={r.visitId} data-testid="report-row" className="border-t border-border">
                      <td className={cellClass}>{when.dateTime(r.completedAt)}</td>
                      <td className={cellClass}>
                        <Link href={`/app/jobs/${r.job.id}`} className={textLink}>
                          {r.job.number}
                        </Link>{' '}
                        {r.job.title}
                      </td>
                      <td className={cellClass}>
                        {r.assignees.length > 0 ? r.assignees.join(', ') : 'Nobody'}
                      </td>
                      <td className={`${cellClass} text-right tabular-nums`}>
                        {r.mediaCount === 0 ? (
                          <Link href={`/app/projects/${r.projectId}`} className={textLink}>
                            None, add some
                          </Link>
                        ) : (
                          r.mediaCount
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  );
}
