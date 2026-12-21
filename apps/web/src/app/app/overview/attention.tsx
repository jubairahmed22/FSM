import Link from 'next/link';
import { ArrowRight, CircleCheck } from 'lucide-react';
import type { Attention, AttentionItem, AttentionKind } from '@fsm/contracts';
import { displayFormatter, type DisplayFormat } from '@fsm/domain';
import { formatMoney, textLink } from '@/components/ui';

type Group = Attention['groups'][number];

/** Whether a role can read any record the queue lists; others never see an empty queue. */
export function canSeeAttention(permissions: readonly string[]): boolean {
  return ['job.read', 'invoice.read', 'quote.read', 'request.read'].some((p) =>
    permissions.includes(p),
  );
}

/** How long ago `since` was, before `asOf`, in the largest whole unit that fits. */
function span(since: string, asOf: string): { value: number; unit: 'minute' | 'hour' | 'day' } {
  const minutes = Math.round((new Date(asOf).getTime() - new Date(since).getTime()) / 60_000);
  const abs = Math.abs(minutes);
  if (abs < 60) return { value: Math.max(1, abs) * Math.sign(minutes || 1), unit: 'minute' };
  if (abs < 24 * 60) return { value: Math.round(minutes / 60), unit: 'hour' };
  return { value: Math.round(minutes / 1440), unit: 'day' };
}

/** "10 days ago" / "in 2 days". */
function relative(since: string, asOf: string, locale: string): string {
  const { value, unit } = span(since, asOf);
  return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-value, unit);
}

/** "2 days", for how long something has waited. */
function duration(since: string, asOf: string, locale: string): string {
  const { value, unit } = span(since, asOf);
  return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'long' }).format(
    Math.abs(value),
  );
}

interface Copy {
  title: string;
  /** Why it matters and what counts, read after the heading. */
  hint: string;
  /** How long it has waited, in the words that fit the record. */
  waited: (since: string, asOf: string, locale: string) => string;
  /** The full list behind a group's top items. */
  all: string;
}

export const ATTENTION_COPY: Record<AttentionKind, Copy> = {
  unbilled_job: {
    title: 'Finished, not billed',
    hint: 'Completed jobs whose value is not yet on an issued invoice. Bill them while the work is fresh.',
    waited: (s, a, l) => `Completed ${relative(s, a, l)}`,
    all: '/app/attention/unbilled_job',
  },
  unclosed_visit: {
    title: 'Visits not closed out',
    hint: 'Booked visits that ended over two hours ago and are still open, so billing and the customer wait.',
    waited: (s, a, l) => `Ended ${relative(s, a, l)}`,
    all: '/app/attention/unclosed_visit',
  },
  overdue_invoice: {
    title: 'Overdue invoices',
    hint: 'Issued, past the due date and not fully paid. Amounts are balances due.',
    waited: (s, a, l) => `Overdue ${duration(s, a, l)}`,
    all: '/app/attention/overdue_invoice',
  },
  quiet_quote: {
    title: 'Quotes with no reply',
    hint: 'Sent over three days ago with no answer. A follow-up call often wins the work.',
    waited: (s, a, l) => `No reply for ${duration(s, a, l)}`,
    all: '/app/attention/quiet_quote',
  },
  waiting_request: {
    title: 'Customers waiting',
    hint: 'New requests untouched for a day, and leads whose follow-up date has come.',
    waited: (s, a, l) => `Waiting ${duration(s, a, l)}`,
    all: '/app/attention/waiting_request',
  },
  unassigned_visit: {
    title: 'Visits with nobody assigned',
    hint: 'Booked in the next seven days with no technician on them.',
    waited: (s, a, l) => `Starts ${relative(s, a, l)}`,
    all: '/app/attention/unassigned_visit',
  },
};

/** One group: heading, count, amount at stake and its oldest items. */
export function AttentionGroup({
  group,
  asOf,
  locale,
  format,
  full = false,
}: {
  group: Group;
  asOf: string;
  locale: string;
  format: DisplayFormat;
  /** On its own page: no "see all" link, and the heading is the page's. */
  full?: boolean;
}) {
  const copy = ATTENTION_COPY[group.kind];
  const dates = displayFormatter(format);
  const count = new Intl.NumberFormat(locale).format(group.count);
  const headingId = `attention-${group.kind}`;
  const Heading = full ? 'h2' : 'h3';
  const more = group.count - group.items.length;
  return (
    <section
      aria-labelledby={headingId}
      data-testid={`attention-${group.kind}`}
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <Heading id={headingId} className="text-title-sm font-semibold">
          {copy.title}{' '}
          <span className="text-secondary" data-testid="attention-count">
            <span className="sr-only">, </span>
            {count}
          </span>
        </Heading>
        {group.totals.length > 0 ? (
          <p className="text-body font-semibold" data-testid="attention-total">
            {group.totals.map((t) => formatMoney(t.amount, t.currency, locale)).join(' · ')}
          </p>
        ) : null}
      </div>
      <p className="-mt-2 text-label text-secondary">{copy.hint}</p>
      <ul className="divide-y divide-border">
        {group.items.map((item) => (
          <AttentionRow
            key={item.id}
            item={item}
            copy={copy}
            asOf={asOf}
            locale={locale}
            exact={dates.dateTime(item.since)}
          />
        ))}
      </ul>
      {!full && more > 0 ? (
        <Link href={copy.all} className={`${textLink} inline-flex items-center gap-1 self-start`}>
          See all {count}
          <span className="sr-only"> {copy.title.toLowerCase()}</span>
          <ArrowRight aria-hidden="true" className="size-4" />
        </Link>
      ) : null}
    </section>
  );
}

function AttentionRow({
  item,
  copy,
  asOf,
  locale,
  exact,
}: {
  item: AttentionItem;
  copy: Copy;
  asOf: string;
  locale: string;
  exact: string;
}) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-2 first:pt-0 last:pb-0">
      <div className="flex min-w-0 flex-col">
        <Link href={item.path} className="truncate font-medium text-primary hover:underline">
          <span className="text-secondary">{item.number}</span> {item.title}
        </Link>
        <span className="text-label text-secondary">
          {item.customerName} ·{' '}
          <time dateTime={item.since} title={exact}>
            {copy.waited(item.since, asOf, locale)}
          </time>
        </span>
      </div>
      <div className="flex flex-col items-end gap-1">
        {item.amount ? (
          <span className="font-semibold tabular-nums">
            {formatMoney(item.amount.amount, item.amount.currency, locale)}
          </span>
        ) : null}
        {item.draftInvoiceId ? (
          <Link href={`/app/invoices/${item.draftInvoiceId}`} className={textLink}>
            Review draft invoice
            <span className="sr-only"> for {item.number}</span>
          </Link>
        ) : null}
      </div>
    </li>
  );
}

/** Everything a member can act on, or a calm "all caught up". */
export function AttentionQueue({
  attention,
  locale,
  format,
}: {
  attention: Attention;
  locale: string;
  format: DisplayFormat;
}) {
  return (
    <section aria-labelledby="attention-heading" className="grid gap-3">
      <div>
        <h2 id="attention-heading" className="text-title-sm font-semibold">
          Needs attention
        </h2>
        <p className="text-label text-secondary">
          Loose ends that cost money or customers when left, oldest first.
        </p>
      </div>
      {attention.groups.length === 0 ? (
        <p
          data-testid="attention-clear"
          className="flex items-center gap-2 rounded-lg border border-border bg-surface p-4"
        >
          <CircleCheck aria-hidden="true" className="size-5 text-success" />
          All caught up: no unbilled work, late payments or waiting customers.
        </p>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {attention.groups.map((g) => (
            <AttentionGroup
              key={g.kind}
              group={g}
              asOf={attention.asOf}
              locale={locale}
              format={format}
            />
          ))}
        </div>
      )}
    </section>
  );
}
