import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { Check, CircleAlert, CircleCheck, CircleX, LayoutDashboard } from 'lucide-react';
import type { Attention, Dashboard, MoneyTotal } from '@fsm/contracts';
import { displayFormatter, type DisplayFormat } from '@fsm/domain';
import { EmptyState, PageHeader, StatusBadge } from '@fsm/design-system';
import { filterControl, formatMoney, primaryButton } from '@/components/ui';
import { apiGet, getApiReadiness, requireActiveOrganization, requireMe } from '@/lib/api';
import { displayFormatOf } from '@/lib/format';
import { homePath } from '@/lib/navigation';
import { AttentionQueue, canSeeAttention } from './attention';

export const metadata: Metadata = { title: 'Overview' };

type Search = { from?: string; to?: string };

interface Metric {
  id: string;
  label: string;
  value: string;
  totals?: MoneyTotal[];
  /** What is counted, shown under the figure and read out after it. */
  definition: string;
  href: string;
  tone?: 'danger';
}

/** A calendar day `days` after `date` (both YYYY-MM-DD). */
function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Today in the organization's timezone, as YYYY-MM-DD. */
function localToday(timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

/** Date presets in the organization's calendar; "This month" is the API default. */
function presets(timezone: string) {
  const today = localToday(timezone);
  const monthStart = `${today.slice(0, 8)}01`;
  const lastMonthEnd = addDays(monthStart, -1);
  return [
    { label: 'This month', from: undefined, to: undefined },
    { label: 'Last month', from: `${lastMonthEnd.slice(0, 8)}01`, to: lastMonthEnd },
    { label: 'Last 30 days', from: addDays(today, -29), to: today },
    { label: 'Year to date', from: `${today.slice(0, 4)}-01-01`, to: today },
  ];
}

function rangeQuery(from?: string, to?: string): string {
  return from && to ? new URLSearchParams({ from, to }).toString() : '';
}

export default async function OverviewPage({ searchParams }: { searchParams: Promise<Search> }) {
  await connection();
  const me = await requireMe('/app/overview');
  const organization = await requireActiveOrganization(me);
  // Technicians have no business overview; their start page is Today in the field app.
  const home = homePath(organization.membership.permissions);
  if (home !== '/app/overview') redirect(home);
  const locale = organization.locale;
  const canView = organization.membership.permissions.includes('reports.view');
  const search = await searchParams;
  const from = search.from?.trim() || undefined;
  const to = search.to?.trim() || undefined;

  const showQueue = canSeeAttention(organization.membership.permissions);
  const [readiness, attention] = await Promise.all([
    getApiReadiness(),
    showQueue ? apiGet<Attention>('/insights/attention', organization.id) : null,
  ]);
  const format = displayFormatOf(organization);

  let dashboard: Dashboard | null = null;
  let rangeError = false;
  let failed = false;
  if (canView) {
    const query = rangeQuery(from, to);
    let result = await apiGet<Dashboard>(
      `/insights/dashboard${query ? `?${query}` : ''}`,
      organization.id,
    );
    if (result.status === 422) {
      // Keep the "now" figures on screen while the dates are corrected.
      rangeError = true;
      result = await apiGet<Dashboard>('/insights/dashboard', organization.id);
    }
    dashboard = result.body;
    failed = !result.body;
  }

  const count = (n: number) => new Intl.NumberFormat(locale).format(n);

  return (
    <>
      <PageHeader
        title="Overview"
        description="What needs attention now across your service business."
      />
      <div className="grid gap-8">
        {!attention ? null : attention.body ? (
          <AttentionQueue attention={attention.body} locale={locale} format={format} />
        ) : (
          <p role="alert" className="text-danger">
            What needs attention could not be loaded. Reload to try again.
          </p>
        )}
        {!canView ? (
          <p className="flex items-center gap-2 text-label text-secondary">
            <LayoutDashboard aria-hidden="true" className="size-4" />
            Business figures are not part of your role. Ask an owner or admin if you need them.
          </p>
        ) : failed || !dashboard ? (
          <p role="alert" className="text-danger">
            The figures could not be loaded. Reload to try again.
          </p>
        ) : (
          <DashboardView
            dashboard={dashboard}
            locale={locale}
            format={format}
            count={count}
            rangeError={rangeError}
            search={{ from, to }}
          />
        )}

        <section
          aria-labelledby="system-status"
          className="rounded-lg border border-border bg-surface p-4"
        >
          <h2 id="system-status" className="text-title-sm font-semibold">
            System status
          </h2>
          <dl className="mt-3 flex flex-wrap items-center gap-3 text-body">
            <dt className="text-secondary">API</dt>
            <dd data-testid="api-status">
              {readiness.state === 'ready' ? (
                <StatusBadge tone="success" icon={<CircleCheck className="size-3.5" />}>
                  Connected
                </StatusBadge>
              ) : readiness.state === 'not_ready' ? (
                <StatusBadge tone="warning" icon={<CircleAlert className="size-3.5" />}>
                  Running, database unavailable
                </StatusBadge>
              ) : (
                <StatusBadge tone="danger" icon={<CircleX className="size-3.5" />}>
                  Unreachable
                </StatusBadge>
              )}
            </dd>
          </dl>
        </section>
      </div>
    </>
  );
}

function DashboardView({
  dashboard: d,
  locale,
  format,
  count,
  rangeError,
  search,
}: {
  dashboard: Dashboard;
  locale: string;
  format: DisplayFormat;
  count: (n: number) => string;
  rangeError: boolean;
  search: Search;
}) {
  const period = rangeQuery(d.range.from, d.range.to);
  const now: Metric[] = [];
  const inPeriod: Metric[] = [];

  if (d.work) {
    now.push(
      {
        id: 'unassigned-visits',
        label: 'Unassigned visits',
        value: count(d.work.unassignedVisits),
        definition: 'Open visits, scheduled or not, with nobody assigned.',
        href: '/app/insights/visits?status=open&assignment=unassigned',
      },
      {
        id: 'jobs-to-schedule',
        label: 'Jobs to schedule',
        value: count(d.work.jobsToSchedule),
        definition: 'Jobs marked ready that are waiting for a visit.',
        href: '/app/insights/jobs?status=ready',
      },
    );
    inPeriod.push({
      id: 'scheduled-visits',
      label: 'Scheduled visits',
      value: count(d.work.scheduledVisits),
      definition: 'Visits starting in the period, except cancelled ones.',
      href: `/app/insights/visits?${period}`,
    });
  }
  if (d.requests) {
    now.push(
      {
        id: 'new-requests',
        label: 'New requests',
        value: count(d.requests.new),
        definition: 'Requests nobody has acted on yet.',
        href: '/app/requests?status=new',
      },
      {
        id: 'open-requests',
        label: 'Open requests',
        value: count(d.requests.open),
        definition: 'Requests that are new, contacted, qualified or quoted.',
        href: '/app/requests',
      },
    );
  }
  if (d.quotes) {
    now.push(
      {
        id: 'quotes-awaiting',
        label: 'Quotes awaiting response',
        value: count(d.quotes.awaiting.count),
        totals: d.quotes.awaiting.totals,
        definition: 'Sent, or changes requested, and waiting for the customer.',
        href: '/app/insights/quotes?status=awaiting',
      },
      {
        id: 'quotes-approved',
        label: 'Approved quotes',
        value: count(d.quotes.approved.count),
        totals: d.quotes.approved.totals,
        definition: 'Approved and not yet turned into a job.',
        href: '/app/insights/quotes?status=approved',
      },
      {
        id: 'quote-drafts',
        label: 'Quote drafts',
        value: count(d.quotes.draft.count),
        totals: d.quotes.draft.totals,
        definition: 'Drafts not sent yet, at their current totals.',
        href: '/app/insights/quotes?status=draft',
      },
    );
    const rate =
      d.quotes.approvalRate === null
        ? 'None sent'
        : new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(
            d.quotes.approvalRate,
          );
    inPeriod.push(
      {
        id: 'quotes-sent',
        label: 'Quotes sent',
        value: count(d.quotes.sent),
        definition: 'Quotes first sent in the period.',
        href: `/app/insights/quotes?${period}`,
      },
      {
        id: 'approval-rate',
        label: 'Approval rate',
        value: rate,
        definition: `${count(d.quotes.won)} of ${count(d.quotes.sent)} quotes first sent in the period approved since.`,
        href: `/app/insights/quotes?${period}&status=won`,
      },
    );
  }
  if (d.invoices) {
    now.push(
      {
        id: 'invoices-outstanding',
        label: 'Outstanding invoices',
        value: count(d.invoices.outstanding.count),
        totals: d.invoices.outstanding.totals,
        definition: 'Issued and not fully paid; amounts are balances due.',
        href: '/app/insights/invoices?status=outstanding',
      },
      {
        id: 'invoices-overdue',
        label: 'Overdue invoices',
        value: count(d.invoices.overdue.count),
        totals: d.invoices.overdue.totals,
        definition: 'Outstanding and past the due date; amounts are balances due.',
        href: '/app/insights/invoices?status=overdue',
        tone: d.invoices.overdue.count > 0 ? 'danger' : undefined,
      },
    );
    inPeriod.push({
      id: 'invoices-issued',
      label: 'Invoices issued',
      value: count(d.invoices.issued.count),
      totals: d.invoices.issued.totals,
      definition: 'Issued in the period and not voided; amounts are invoice totals.',
      href: `/app/insights/invoices?${period}&status=billed`,
    });
  }

  const dates = displayFormatter({ ...format, timeZone: d.timezone });
  const asOf = dates.dateTime(d.asOf);
  const zone = d.timezone.replace(/_/g, ' ');
  const periodLabel = dates.dayRange(d.range.from, d.range.to);
  const choices = presets(d.timezone);
  const isDefault = !search.from && !search.to;

  if (now.length === 0 && inPeriod.length === 0) {
    return (
      <EmptyState icon={<LayoutDashboard className="size-8" />} title="No business figures">
        Your role includes reports but none of the records they count. Ask an owner or admin if you
        need them.
      </EmptyState>
    );
  }

  return (
    <>
      <p className="text-label text-secondary" data-testid="dashboard-as-of">
        Figures as of {asOf}, {zone} time. Every figure links to the records it counts.
      </p>

      {now.length > 0 ? (
        <section aria-labelledby="now-heading" className="grid gap-3">
          <h2 id="now-heading" className="text-title-sm font-semibold">
            Figures right now
          </h2>
          <MetricGrid metrics={now} locale={locale} />
        </section>
      ) : null}

      {inPeriod.length > 0 ? (
        <section aria-labelledby="period-heading" className="grid gap-3">
          <h2 id="period-heading" className="text-title-sm font-semibold">
            {rangeError ? 'Activity in a period' : `Activity, ${periodLabel}`}
          </h2>
          <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
            <nav aria-label="Date presets">
              <ul className="flex flex-wrap gap-2">
                {choices.map((p) => {
                  const current = p.from
                    ? search.from === p.from && search.to === p.to
                    : isDefault && !rangeError;
                  const query = rangeQuery(p.from, p.to);
                  return (
                    <li key={p.label}>
                      <Link
                        href={`/app/overview${query ? `?${query}` : ''}`}
                        aria-current={current ? 'true' : undefined}
                        className={`inline-flex h-10 items-center gap-1 rounded-md border px-3 text-label font-medium ${
                          current
                            ? 'border-brand bg-brand-subtle text-primary'
                            : 'border-border-strong bg-surface hover:bg-surface-muted'
                        }`}
                      >
                        {current ? <Check aria-hidden="true" className="size-4" /> : null}
                        {p.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
            <form
              action="/app/overview"
              aria-label="Custom dates"
              className="flex flex-wrap items-end gap-3"
            >
              <label className="flex flex-col gap-1 text-label font-medium">
                From
                <input
                  type="date"
                  name="from"
                  required
                  defaultValue={search.from ?? d.range.from}
                  className={filterControl}
                />
              </label>
              <label className="flex flex-col gap-1 text-label font-medium">
                To
                <input
                  type="date"
                  name="to"
                  required
                  defaultValue={search.to ?? d.range.to}
                  className={filterControl}
                />
              </label>
              <button type="submit" className={primaryButton}>
                Apply
              </button>
            </form>
          </div>
          {rangeError ? (
            <p role="alert" className="text-danger">
              Check the dates: the start must come first, and the period can be at most 366 days.
            </p>
          ) : (
            <MetricGrid metrics={inPeriod} locale={locale} />
          )}
        </section>
      ) : null}
    </>
  );
}

function MetricGrid({ metrics, locale }: { metrics: Metric[]; locale: string }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {metrics.map((m) => (
        <li
          key={m.id}
          data-testid={`metric-${m.id}`}
          className={`relative flex flex-col gap-1 rounded-lg border bg-surface p-4 hover:border-brand ${
            m.tone === 'danger' ? 'border-danger' : 'border-border'
          }`}
        >
          {/* The link covers the whole card; its name is the label and the figure. */}
          <Link
            href={m.href}
            aria-describedby={`${m.id}-definition`}
            className="flex flex-col gap-1 after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-focus"
          >
            <span className="text-label font-medium text-secondary">{m.label}</span>
            <span className="text-title-lg font-semibold" data-testid="metric-value">
              {m.value}
            </span>
          </Link>
          {m.totals && m.totals.length > 0 ? (
            <ul aria-label={`${m.label}, amounts`} className="text-body">
              {m.totals.map((t) => (
                <li key={t.currency} data-testid="metric-amount">
                  {formatMoney(t.amount, t.currency, locale)}
                </li>
              ))}
            </ul>
          ) : null}
          {m.tone === 'danger' ? (
            <span className="text-label font-medium text-danger">
              <CircleAlert aria-hidden="true" className="mr-1 inline size-3.5 align-[-2px]" />
              Past due
            </span>
          ) : null}
          <p id={`${m.id}-definition`} className="text-label text-secondary">
            {m.definition}
          </p>
        </li>
      ))}
    </ul>
  );
}
