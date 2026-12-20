import Link from 'next/link';
import type { InvoiceSummary, JobSummary, QuoteSummary, RequestSummary } from '@fsm/contracts';
import type { DisplayFormatter } from '@fsm/domain';
import { formatMoney } from '@/components/ui';
import { apiGet } from '@/lib/api';

type Tile = { key: string; label: string; value: string; detail: string; href: string };

/** Sums money strings of one currency; returns null when the list mixes currencies. */
function sum(items: { amount: string; currency: string }[]) {
  const currencies = new Set(items.map((i) => i.currency));
  if (currencies.size > 1) return null;
  const cents = items.reduce((n, i) => n + Math.round(Number(i.amount) * 100), 0);
  return { amount: (cents / 100).toFixed(2), currency: [...currencies][0] ?? '' };
}

/**
 * The customer's open work and money in one row, each linking to its tab, so the office sees
 * where things stand without opening every tab. Tiles follow the viewer's permissions.
 */
export async function CustomerAtAGlance({
  organizationId,
  customerId,
  locale,
  fmt,
  can,
}: {
  organizationId: string;
  customerId: string;
  locale: string;
  fmt: DisplayFormatter;
  can: (permission: string) => boolean;
}) {
  const base = `/app/customers/${customerId}`;
  const q = `customerId=${customerId}&limit=100`;
  const [requests, quotes, jobs, invoices] = await Promise.all([
    can('request.read')
      ? apiGet<{ data: RequestSummary[] }>(`/requests?${q}&status=open`, organizationId)
      : null,
    can('quote.read')
      ? apiGet<{ data: QuoteSummary[] }>(`/quotes?${q}&status=open`, organizationId)
      : null,
    can('job.read') || can('job.read_assigned')
      ? apiGet<{ data: JobSummary[] }>(`/jobs?${q}&status=open`, organizationId)
      : null,
    can('invoice.read')
      ? apiGet<{ data: InvoiceSummary[] }>(`/invoices?${q}&status=outstanding`, organizationId)
      : null,
  ]);

  const tiles: Tile[] = [];
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

  if (requests?.body) {
    const list = requests.body.data;
    tiles.push({
      key: 'requests',
      label: 'Open requests',
      value: String(list.length),
      detail: list.length === 0 ? 'Nothing waiting' : `Latest: ${list[0]!.title}`,
      href: `${base}?tab=requests`,
    });
  }
  if (quotes?.body) {
    const list = quotes.body.data;
    const awaiting = list.filter((x) => x.status === 'sent' || x.status === 'changes_requested');
    const total = sum(list.map((x) => ({ amount: x.total, currency: x.currency })));
    tiles.push({
      key: 'quotes',
      label: 'Open quotes',
      value: String(list.length),
      detail:
        list.length === 0
          ? 'None in progress'
          : [
              total ? formatMoney(total.amount, total.currency, locale) : null,
              awaiting.length ? `${count(awaiting.length, 'awaits', 'await')} the customer` : null,
            ]
              .filter(Boolean)
              .join(' · '),
      href: `${base}?tab=quotes`,
    });
  }
  if (jobs?.body) {
    const list = jobs.body.data;
    const next = list
      .flatMap((j) => (j.nextVisit ? [j.nextVisit.startAt] : []))
      .sort()
      .at(0);
    tiles.push({
      key: 'jobs',
      label: 'Open jobs',
      value: String(list.length),
      detail: next
        ? `Next visit ${fmt.date(next)}, ${fmt.time(next)}`
        : list.length
          ? 'No visit booked'
          : 'No work in progress',
      href: `${base}?tab=jobs`,
    });
  }
  if (invoices?.body) {
    const list = invoices.body.data;
    const balance = sum(list.map((x) => ({ amount: x.balance, currency: x.currency })));
    const overdue = list.filter((x) => x.status === 'overdue').length;
    tiles.push({
      key: 'balance',
      label: 'Balance due',
      value:
        list.length === 0
          ? 'Nothing owed'
          : balance
            ? formatMoney(balance.amount, balance.currency, locale)
            : count(list.length, 'invoice', 'invoices'),
      detail:
        list.length === 0
          ? 'All invoices are paid'
          : [
              count(list.length, 'unpaid invoice', 'unpaid invoices'),
              overdue ? `${overdue} overdue` : null,
            ]
              .filter(Boolean)
              .join(' · '),
      href: `${base}?tab=invoices`,
    });
  }

  if (tiles.length === 0) return null;
  return (
    <section aria-labelledby="glance-heading" className="mb-6">
      <h2 id="glance-heading" className="sr-only">
        At a glance
      </h2>
      <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="customer-glance">
        {tiles.map((t) => (
          <li key={t.key}>
            <Link
              href={t.href}
              className="grid h-full gap-1 rounded-lg border border-border bg-surface p-4 hover:border-brand focus-visible:border-brand"
            >
              <span className="text-label text-secondary">{t.label}</span>
              <span className="text-title-sm font-semibold tabular-nums">{t.value}</span>
              <span className="text-caption text-secondary">{t.detail}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
