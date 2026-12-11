import type { Metadata } from 'next';
import Link from 'next/link';
import { FileText } from 'lucide-react';
import type { QuoteReport } from '@fsm/contracts';
import { EmptyState } from '@fsm/design-system';
import { formatMoney, textLink } from '@/components/ui';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { QUOTE_STATUS_LABELS, QuoteStatusBadge } from '../../quotes/status';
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

export const metadata: Metadata = { title: 'Quote report' };

const STATUS = [
  { value: 'all', label: 'Every status' },
  { value: 'open', label: 'Open' },
  { value: 'awaiting', label: 'Awaiting response' },
  { value: 'won', label: 'Won (approved or converted)' },
  ...Object.entries(QUOTE_STATUS_LABELS).map(([value, label]) => ({ value, label })),
];

export default async function QuoteReportPage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireMe('/app/insights/quotes');
  const organization = await requireActiveOrganization(me);
  const permissions = organization.membership.permissions;
  if (!permissions.includes('reports.view') || !permissions.includes('quote.read')) {
    return <NoReportAccess what="quote reports" />;
  }
  const search = await searchParams;
  const query = reportQuery(search, ['status']);
  const { status, body } = await apiGet<QuoteReport>(`/insights/quotes?${query}`, organization.id);
  const date = new Intl.DateTimeFormat(organization.locale, {
    dateStyle: 'medium',
    timeZone: organization.timezone,
  });
  const money = (amount: string, currency: string) =>
    formatMoney(amount, currency, organization.locale);

  return (
    <>
      <ReportFilters
        kind="quotes"
        search={search}
        dateHint="day the quote was first sent (drafts never sent only show without dates)"
        filters={[{ name: 'status', label: 'Status', options: STATUS, fallback: 'all' }]}
      />
      {!body ? (
        <ReportFailed status={status} />
      ) : (
        <>
          <ReportSummary
            kind="quotes"
            noun={['quote', 'quotes']}
            report={body}
            query={query}
            canExport={permissions.includes('data.export')}
          />
          {body.totals.length > 0 ? (
            <ul aria-label="Totals by currency" className="flex flex-wrap gap-3">
              {body.totals.map((t) => (
                <li
                  key={t.currency}
                  className="rounded-md border border-border bg-surface px-3 py-2 text-body"
                >
                  <span className="font-semibold">{money(t.amount, t.currency)}</span>{' '}
                  <span className="text-secondary">
                    across {t.count} {t.count === 1 ? 'quote' : 'quotes'}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {body.rows.length === 0 ? (
            <EmptyState icon={<FileText className="size-8" />} title="No quotes match">
              Try other dates or another status.
            </EmptyState>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border bg-surface">
              <table className={tableClass}>
                <caption className="sr-only">Quotes, by first send date</caption>
                <thead className="text-label text-secondary">
                  <tr>
                    <th scope="col" className={headClass}>
                      First sent
                    </th>
                    <th scope="col" className={headClass}>
                      Quote
                    </th>
                    <th scope="col" className={headClass}>
                      Customer
                    </th>
                    <th scope="col" className={headClass}>
                      Status
                    </th>
                    <th scope="col" className={`${headClass} text-right`}>
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {body.rows.map((r) => (
                    <tr key={r.id} data-testid="report-row" className="border-t border-border">
                      <td className={cellClass}>
                        {r.firstSentAt ? date.format(new Date(r.firstSentAt)) : 'Not sent'}
                      </td>
                      <td className={cellClass}>
                        <Link href={`/app/quotes/${r.id}`} className={textLink}>
                          {r.number}
                        </Link>{' '}
                        {r.title}
                      </td>
                      <td className={cellClass}>{r.customerName}</td>
                      <td className={cellClass}>
                        <QuoteStatusBadge status={r.status} />
                      </td>
                      <td className={`${cellClass} text-right tabular-nums`}>
                        {money(r.total, r.currency)}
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
