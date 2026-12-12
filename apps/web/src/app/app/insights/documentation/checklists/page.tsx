import type { Metadata } from 'next';
import Link from 'next/link';
import { ClipboardCheck } from 'lucide-react';
import type { Branch, DocumentationChecklists, Member } from '@fsm/contracts';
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

export const metadata: Metadata = { title: 'Submitted checklists' };

const ACTION = '/app/insights/documentation/checklists';

/** VIS-027 drill-down: the checklists behind the "Checklists submitted" figure. */
export default async function DocumentationChecklistsPage({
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
  const [list, branches, members] = await Promise.all([
    apiGet<DocumentationChecklists>(
      `/insights/documentation/checklists?${docQuery(search)}`,
      organization.id,
    ),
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
      {!body ? (
        <ReportFailed status={list.status} />
      ) : (
        <>
          <p role="status" className="text-body" data-testid="report-summary">
            <strong>
              {body.total.toLocaleString()} submitted checklist{body.total === 1 ? '' : 's'}
            </strong>{' '}
            from {body.range.from} to {body.range.to}
            {body.truncated ? (
              <span className="block text-label text-secondary">
                Showing the first {body.rows.length}. Narrow the dates to see the rest.
              </span>
            ) : null}
          </p>
          {body.rows.length === 0 ? (
            <EmptyState
              icon={<ClipboardCheck className="size-8" />}
              title="No checklists submitted"
            >
              Try other dates or filters.
            </EmptyState>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border bg-surface">
              <table className={tableClass}>
                <caption className="sr-only">Submitted checklists, newest first</caption>
                <thead className="text-label text-secondary">
                  <tr>
                    <th scope="col" className={headClass}>
                      Submitted
                    </th>
                    <th scope="col" className={headClass}>
                      Checklist
                    </th>
                    <th scope="col" className={headClass}>
                      Job
                    </th>
                    <th scope="col" className={headClass}>
                      By
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {body.rows.map((r) => (
                    <tr key={r.runId} data-testid="report-row" className="border-t border-border">
                      <td className={cellClass}>{when.dateTime(r.submittedAt)}</td>
                      <td className={cellClass}>{r.name}</td>
                      <td className={cellClass}>
                        <Link href={`/app/jobs/${r.job.id}`} className={textLink}>
                          {r.job.number}
                        </Link>{' '}
                        {r.job.title}
                      </td>
                      <td className={cellClass}>{r.submittedBy ?? 'Unknown'}</td>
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
