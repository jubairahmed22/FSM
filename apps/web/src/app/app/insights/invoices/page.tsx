import type { Metadata } from 'next';
import Link from 'next/link';
import { Receipt } from 'lucide-react';
import type { InvoiceReport } from '@fsm/contracts';
import { EmptyState } from '@fsm/design-system';
import { formatMoney, textLink } from '@/components/ui';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { InvoiceStatusBadge } from '../../invoices/status';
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

export const metadata: Metadata = { title: 'Invoice report' };

const STATUS = [
  { value: 'all', label: 'Every status' },
  { value: 'billed', label: 'Issued (not voided)' },
  { value: 'outstanding', label: 'Outstanding' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'paid', label: 'Paid' },
  { value: 'draft', label: 'Draft' },
  { value: 'void', label: 'Void' },
];

export default async function InvoiceReportPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const me = await requireMe('/app/insights/invoices');
  const organization = await requireActiveOrganization(me);
  const permissions = organization.membership.permissions;
  if (!permissions.includes('reports.view') || !permissions.includes('invoice.read')) {
    return <NoReportAccess what="invoice reports" />;
  }
  const search = await searchParams;
  const query = reportQuery(search, ['status']);
  const { status, body } = await apiGet<InvoiceReport>(
    `/insights/invoices?${query}`,
    organization.id,
  );
  const date = (iso: string) =>
    new Intl.DateTimeFormat(organization.locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(
      new Date(`${iso}T00:00:00Z`),
    );
  const money = (amount: string, currency: string) =>
    formatMoney(amount, currency, organization.locale);

  return (
    <>
      <ReportFilters
        kind="invoices"
        search={search}
        dateHint="issue date (drafts only show without dates)"
        filters={[{ name: 'status', label: 'Status', options: STATUS, fallback: 'all' }]}
      />
      {!body ? (
        <ReportFailed status={status} />
      ) : (
        <>
          <ReportSummary
            kind="invoices"
            noun={['invoice', 'invoices']}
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
                  <span className="font-semibold">{money(t.total, t.currency)}</span> invoiced,{' '}
                  {money(t.paid, t.currency)} paid,{' '}
                  <span className="font-semibold">{money(t.balance, t.currency)}</span> due{' '}
                  <span className="text-secondary">
                    ({t.count} {t.count === 1 ? 'invoice' : 'invoices'})
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {body.rows.length === 0 ? (
            <EmptyState icon={<Receipt className="size-8" />} title="No invoices match">
              Try other dates or another status.
            </EmptyState>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border bg-surface">
              <table className={tableClass}>
                <caption className="sr-only">Invoices, by issue date</caption>
                <thead className="text-label text-secondary">
                  <tr>
                    <th scope="col" className={headClass}>
                      Issued
                    </th>
                    <th scope="col" className={headClass}>
                      Invoice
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
                    <th scope="col" className={`${headClass} text-right`}>
                      Balance
                    </th>
                    <th scope="col" className={headClass}>
                      Due
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {body.rows.map((r) => (
                    <tr key={r.id} data-testid="report-row" className="border-t border-border">
                      <td className={cellClass}>{r.issueDate ? date(r.issueDate) : 'Draft'}</td>
                      <td className={cellClass}>
                        <Link href={`/app/invoices/${r.id}`} className={textLink}>
                          {r.number}
                        </Link>{' '}
                        {r.title}
                      </td>
                      <td className={cellClass}>{r.customerName}</td>
                      <td className={cellClass}>
                        <InvoiceStatusBadge status={r.status} />
                      </td>
                      <td className={`${cellClass} text-right tabular-nums`}>
                        {money(r.total, r.currency)}
                      </td>
                      <td className={`${cellClass} text-right tabular-nums`}>
                        {money(r.balance, r.currency)}
                      </td>
                      <td className={cellClass}>{date(r.dueDate)}</td>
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
