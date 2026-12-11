import type { Metadata } from 'next';
import Link from 'next/link';
import { CalendarDays } from 'lucide-react';
import type { VisitReport } from '@fsm/contracts';
import { EmptyState } from '@fsm/design-system';
import { textLink } from '@/components/ui';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { formatWindow, VisitStatusBadge } from '../../jobs/status';
import {
  cellClass,
  headClass,
  NoReportAccess,
  ReportFailed,
  ReportFilters,
  reportQuery,
  ReportSummary,
  tableClass,
  type Search,
} from '../shared';
import { displayFormatOf } from '@/lib/format';

export const metadata: Metadata = { title: 'Visit report' };

const STATUS = [
  { value: 'active', label: 'All but cancelled' },
  { value: 'open', label: 'Open (not finished)' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'missed', label: 'Missed' },
  { value: 'all', label: 'Every status' },
];
const ASSIGNMENT = [
  { value: 'any', label: 'Anyone or nobody' },
  { value: 'unassigned', label: 'Nobody assigned' },
];

export default async function VisitReportPage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireMe('/app/insights/visits');
  const organization = await requireActiveOrganization(me);
  const permissions = organization.membership.permissions;
  if (!permissions.includes('reports.view') || !permissions.includes('job.read')) {
    return <NoReportAccess what="visit reports" />;
  }
  const search = await searchParams;
  const query = reportQuery(search, ['status', 'assignment']);
  const { status, body } = await apiGet<VisitReport>(`/insights/visits?${query}`, organization.id);

  return (
    <>
      <ReportFilters
        kind="visits"
        search={search}
        dateHint="visit start"
        filters={[
          { name: 'status', label: 'Status', options: STATUS, fallback: 'active' },
          { name: 'assignment', label: 'Assigned', options: ASSIGNMENT, fallback: 'any' },
        ]}
      />
      {!body ? (
        <ReportFailed status={status} />
      ) : (
        <>
          <ReportSummary
            kind="visits"
            noun={['visit', 'visits']}
            report={body}
            query={query}
            canExport={permissions.includes('data.export')}
          />
          {body.rows.length === 0 ? (
            <EmptyState icon={<CalendarDays className="size-8" />} title="No visits match">
              Try other dates or another status.
            </EmptyState>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border bg-surface">
              <table className={tableClass}>
                <caption className="sr-only">Visits, earliest first</caption>
                <thead className="text-label text-secondary">
                  <tr>
                    <th scope="col" className={headClass}>
                      When
                    </th>
                    <th scope="col" className={headClass}>
                      Job
                    </th>
                    <th scope="col" className={headClass}>
                      Customer
                    </th>
                    <th scope="col" className={headClass}>
                      Status
                    </th>
                    <th scope="col" className={headClass}>
                      Assigned
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {body.rows.map((r) => (
                    <tr key={r.id} data-testid="report-row" className="border-t border-border">
                      <td className={cellClass}>
                        {r.startAt && r.endAt
                          ? formatWindow(
                              displayFormatOf(organization),
                              { startAt: r.startAt, endAt: r.endAt, timezone: body.timezone },
                              false,
                            )
                          : 'Not scheduled'}
                      </td>
                      <td className={cellClass}>
                        <Link href={`/app/jobs/${r.jobId}`} className={textLink}>
                          {r.jobNumber}
                        </Link>{' '}
                        {r.jobTitle}
                      </td>
                      <td className={cellClass}>{r.customerName}</td>
                      <td className={cellClass}>
                        <VisitStatusBadge status={r.status} />
                      </td>
                      <td className={cellClass}>
                        {r.assignees.length > 0 ? r.assignees.join(', ') : 'Nobody'}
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
