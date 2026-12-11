import type { Metadata } from 'next';
import Link from 'next/link';
import { ClipboardList } from 'lucide-react';
import type { RequestReport } from '@fsm/contracts';
import { EmptyState } from '@fsm/design-system';
import { textLink } from '@/components/ui';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { formatterFor } from '@/lib/format';
import {
  FollowUpOverdueBadge,
  REQUEST_SOURCE_LABELS,
  RequestStatusBadge,
} from '../../requests/status';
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

export const metadata: Metadata = { title: 'Request report' };

const STATUS = [
  { value: 'all', label: 'Every status' },
  { value: 'open', label: 'Open' },
  { value: 'converted', label: 'Converted to a job' },
  { value: 'lost', label: 'Lost (declined or closed)' },
];
const SOURCE = [
  { value: '', label: 'Every source' },
  ...Object.entries(REQUEST_SOURCE_LABELS).map(([value, label]) => ({ value, label })),
];
const FOLLOW_UP = [
  { value: '', label: 'Any' },
  { value: 'overdue', label: 'Overdue' },
];

/** REQ-005: requests grouped by lead source, with overdue follow-ups. */
export default async function RequestReportPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const me = await requireMe('/app/insights/requests');
  const organization = await requireActiveOrganization(me);
  const permissions = organization.membership.permissions;
  if (!permissions.includes('reports.view') || !permissions.includes('request.read')) {
    return <NoReportAccess what="request reports" />;
  }
  const search = await searchParams;
  const query = reportQuery(search, ['status', 'source', 'followUp']);
  const { status, body } = await apiGet<RequestReport>(
    `/insights/requests?${query}`,
    organization.id,
  );
  const date = formatterFor(organization);

  return (
    <>
      <ReportFilters
        kind="requests"
        search={search}
        dateHint="day the request was received"
        filters={[
          { name: 'status', label: 'Status', options: STATUS, fallback: 'all' },
          { name: 'source', label: 'Source', options: SOURCE, fallback: '' },
          { name: 'followUp', label: 'Follow-up', options: FOLLOW_UP, fallback: '' },
        ]}
      />
      {!body ? (
        <ReportFailed status={status} />
      ) : (
        <>
          <ReportSummary
            kind="requests"
            noun={['request', 'requests']}
            report={body}
            query={query}
            canExport={permissions.includes('data.export')}
          />
          {body.bySource.length > 0 ? (
            <div className="overflow-x-auto rounded-lg border border-border bg-surface">
              <table className={tableClass} data-testid="requests-by-source">
                <caption className="px-4 pt-3 text-left text-title-sm font-semibold">
                  By source
                </caption>
                <thead className="text-label text-secondary">
                  <tr>
                    <th scope="col" className={headClass}>
                      Source
                    </th>
                    {['Requests', 'Open', 'Converted', 'Lost', 'Follow-ups overdue'].map((h) => (
                      <th key={h} scope="col" className={`${headClass} text-right`}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {body.bySource.map((g) => (
                    <tr key={g.source} className="border-t border-border">
                      <th scope="row" className={`${cellClass} font-medium`}>
                        {REQUEST_SOURCE_LABELS[g.source]}
                      </th>
                      {[g.count, g.open, g.converted, g.lost, g.followUpsOverdue].map((n, i) => (
                        <td key={i} className={`${cellClass} text-right tabular-nums`}>
                          {n}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {body.rows.length === 0 ? (
            <EmptyState icon={<ClipboardList className="size-8" />} title="No requests match">
              Try other dates, another status or another source.
            </EmptyState>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border bg-surface">
              <table className={tableClass}>
                <caption className="sr-only">Requests, by date received</caption>
                <thead className="text-label text-secondary">
                  <tr>
                    <th scope="col" className={headClass}>
                      Received
                    </th>
                    <th scope="col" className={headClass}>
                      Request
                    </th>
                    <th scope="col" className={headClass}>
                      Customer
                    </th>
                    <th scope="col" className={headClass}>
                      Source
                    </th>
                    <th scope="col" className={headClass}>
                      Status
                    </th>
                    <th scope="col" className={headClass}>
                      Follow up
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {body.rows.map((r) => (
                    <tr key={r.id} data-testid="report-row" className="border-t border-border">
                      <td className={cellClass}>{date.date(r.createdAt)}</td>
                      <td className={cellClass}>
                        <Link href={`/app/requests/${r.id}`} className={textLink}>
                          {r.number}
                        </Link>{' '}
                        {r.title}
                      </td>
                      <td className={cellClass}>{r.customerName}</td>
                      <td className={cellClass}>{REQUEST_SOURCE_LABELS[r.source]}</td>
                      <td className={cellClass}>
                        <RequestStatusBadge status={r.status} />
                      </td>
                      <td className={cellClass}>
                        <span className="flex flex-wrap items-center gap-2">
                          {r.followUpOn ? date.day(r.followUpOn) : '—'}
                          {r.followUpOverdue ? <FollowUpOverdueBadge /> : null}
                        </span>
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
