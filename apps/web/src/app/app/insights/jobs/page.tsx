import type { Metadata } from 'next';
import Link from 'next/link';
import { Briefcase } from 'lucide-react';
import type { JobReport } from '@fsm/contracts';
import { EmptyState } from '@fsm/design-system';
import { textLink } from '@/components/ui';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { JOB_STATUS_LABELS, JobStatusBadge, PRIORITY_LABELS } from '../../jobs/status';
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

export const metadata: Metadata = { title: 'Job report' };

const STATUS = [
  { value: 'all', label: 'Every status' },
  { value: 'open', label: 'Open' },
  ...Object.entries(JOB_STATUS_LABELS).map(([value, label]) => ({ value, label })),
];

export default async function JobReportPage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireMe('/app/insights/jobs');
  const organization = await requireActiveOrganization(me);
  const permissions = organization.membership.permissions;
  if (!permissions.includes('reports.view') || !permissions.includes('job.read')) {
    return <NoReportAccess what="job reports" />;
  }
  const search = await searchParams;
  const query = reportQuery(search, ['status']);
  const { status, body } = await apiGet<JobReport>(`/insights/jobs?${query}`, organization.id);
  const date = new Intl.DateTimeFormat(organization.locale, {
    dateStyle: 'medium',
    timeZone: organization.timezone,
  });

  return (
    <>
      <ReportFilters
        kind="jobs"
        search={search}
        dateHint="day the job was created"
        filters={[{ name: 'status', label: 'Status', options: STATUS, fallback: 'all' }]}
      />
      {!body ? (
        <ReportFailed status={status} />
      ) : (
        <>
          <ReportSummary
            kind="jobs"
            noun={['job', 'jobs']}
            report={body}
            query={query}
            canExport={permissions.includes('data.export')}
          />
          {body.rows.length === 0 ? (
            <EmptyState icon={<Briefcase className="size-8" />} title="No jobs match">
              Try other dates or another status.
            </EmptyState>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border bg-surface">
              <table className={tableClass}>
                <caption className="sr-only">Jobs, oldest first</caption>
                <thead className="text-label text-secondary">
                  <tr>
                    <th scope="col" className={headClass}>
                      Created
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
                      Priority
                    </th>
                    <th scope="col" className={`${headClass} text-right`}>
                      Visits
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {body.rows.map((r) => (
                    <tr key={r.id} data-testid="report-row" className="border-t border-border">
                      <td className={cellClass}>{date.format(new Date(r.createdAt))}</td>
                      <td className={cellClass}>
                        <Link href={`/app/jobs/${r.id}`} className={textLink}>
                          {r.number}
                        </Link>{' '}
                        {r.title}
                      </td>
                      <td className={cellClass}>{r.customerName}</td>
                      <td className={cellClass}>
                        <JobStatusBadge status={r.status} />
                      </td>
                      <td className={cellClass}>{PRIORITY_LABELS[r.priority]}</td>
                      <td className={`${cellClass} text-right tabular-nums`}>{r.visitCount}</td>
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
