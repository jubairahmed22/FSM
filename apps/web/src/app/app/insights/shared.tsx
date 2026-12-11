import Link from 'next/link';
import { Download, ShieldAlert } from 'lucide-react';
import { REPORT_ROW_LIMIT } from '@fsm/contracts';
import { EmptyState } from '@fsm/design-system';
import { filterControl, primaryButton, secondaryButton, textLink } from '@/components/ui';

export type ReportKind = 'visits' | 'jobs' | 'quotes' | 'invoices' | 'requests';

export type Search = Record<string, string | undefined>;

/** The API query for a report: dates and the given filters, leaving out empty fields. */
export function reportQuery(search: Search, keys: readonly string[]): URLSearchParams {
  const query = new URLSearchParams();
  for (const key of ['from', 'to', ...keys]) {
    const value = search[key]?.trim();
    if (value) query.set(key, value);
  }
  return query;
}

export function NoReportAccess({ what }: { what: string }) {
  return (
    <EmptyState icon={<ShieldAlert className="size-8" />} title={`You cannot see ${what}`}>
      Your role does not include reports on these records. Ask an owner or admin if you need them.
    </EmptyState>
  );
}

export function ReportFailed({ status }: { status: number }) {
  return (
    <p role="alert" className="text-danger">
      {status === 422
        ? 'Check the dates: choose both a start and an end, the start first, and at most 366 days.'
        : 'The report could not be loaded. Reload to try again.'}
    </p>
  );
}

export interface FilterOption {
  value: string;
  label: string;
}

/** GET form: the URL holds the filters, so a report can be bookmarked or shared with the team. */
export function ReportFilters({
  kind,
  search,
  filters,
  dateHint,
}: {
  kind: ReportKind;
  search: Search;
  filters: { name: string; label: string; options: FilterOption[]; fallback: string }[];
  /** What the dates apply to, e.g. "visit start". */
  dateHint: string;
}) {
  return (
    <form
      action={`/app/insights/${kind}`}
      aria-label="Report filters"
      className="flex flex-wrap items-end gap-3"
    >
      <label className="flex flex-col gap-1 text-label font-medium">
        From
        <input type="date" name="from" defaultValue={search.from ?? ''} className={filterControl} />
      </label>
      <label className="flex flex-col gap-1 text-label font-medium">
        To
        <input type="date" name="to" defaultValue={search.to ?? ''} className={filterControl} />
      </label>
      {filters.map((f) => (
        <label key={f.name} className="flex flex-col gap-1 text-label font-medium">
          {f.label}
          <select
            name={f.name}
            defaultValue={search[f.name] ?? f.fallback}
            className={filterControl}
          >
            {f.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      ))}
      <button type="submit" className={primaryButton}>
        Apply
      </button>
      <Link href={`/app/insights/${kind}`} className={`${textLink} self-center`}>
        Clear
      </Link>
      <p className="basis-full text-label text-secondary">
        Dates filter on the {dateHint}. Leave both empty for all dates.
      </p>
    </form>
  );
}

export function ReportSummary({
  kind,
  noun,
  report,
  query,
  canExport,
}: {
  kind: ReportKind;
  noun: [string, string];
  report: {
    total: number;
    truncated: boolean;
    range: { from: string; to: string } | null;
    timezone: string;
  };
  query: URLSearchParams;
  canExport: boolean;
}) {
  const what = report.total === 1 ? noun[0] : noun[1];
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p role="status" className="text-body" data-testid="report-summary">
        <strong>
          {report.total.toLocaleString()} {what}
        </strong>{' '}
        {report.range ? `from ${report.range.from} to ${report.range.to}` : 'for all dates'} ·{' '}
        {report.timezone.replace(/_/g, ' ')} time
        {report.truncated ? (
          <span className="block text-label text-secondary">
            Showing the first {REPORT_ROW_LIMIT} rows. Export to get all of them.
          </span>
        ) : null}
      </p>
      {canExport ? (
        <a href={`/app/insights/export/${kind}?${query}`} className={secondaryButton} download>
          <Download aria-hidden="true" className="size-4" />
          Export CSV
        </a>
      ) : null}
    </div>
  );
}

export const tableClass = 'w-full text-left text-body';
export const cellClass = 'px-4 py-2';
export const headClass = 'px-4 py-2 font-medium';
