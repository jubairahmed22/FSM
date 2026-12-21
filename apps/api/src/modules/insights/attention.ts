import type {
  Attention,
  AttentionItem,
  AttentionKind,
  AttentionQuery,
  MoneyTotal,
} from '@fsm/contracts';
import { currencyMinorDigits, fromMinor } from '@fsm/domain';
import { sql, type SQL, type Transaction } from '@fsm/database';

/** A visit counts as left open this long after its booked end. */
const UNCLOSED_AFTER = sql`interval '2 hours'`;
/** A sent quote counts as quiet after this long without an answer. */
const QUIET_AFTER = sql`interval '3 days'`;
/** A new request counts as waiting after this long untouched. */
const WAITING_AFTER = sql`interval '1 day'`;
/** Unassigned visits are listed this far ahead. */
const UNASSIGNED_AHEAD = sql`interval '7 days'`;

const UNDER_WAY_OR_BOOKED = sql`('scheduled', 'dispatched', 'en_route', 'on_site', 'in_progress')`;

/**
 * Each group is one query returning the same columns: id, number, title, customer_name, since,
 * amount_minor, currency, draft_invoice_id and path. Every query names the organization; row-level
 * security applies as well.
 */
function groupQuery(kind: AttentionKind, org: string): SQL {
  switch (kind) {
    case 'unbilled_job':
      // Completed and either never invoiced, or worth more than what has been issued. A draft
      // invoice does not count as billed: the customer has not been asked for the money yet.
      return sql`select j.id, j.number, j.title, c.display_name as customer_name,
          j.status_changed_at as since,
          greatest(j.total_minor - coalesce(b.issued, 0), 0) as amount_minor, j.currency,
          b.draft_id as draft_invoice_id, '/app/jobs/' || j.id as path
        from jobs j
        join customers c on c.organization_id = j.organization_id and c.id = j.customer_id
        left join lateral (
          select sum(i.total_minor) filter (where i.lifecycle = 'issued') as issued,
            (array_agg(i.id order by i.created_at desc) filter (where i.lifecycle = 'draft'))[1]
              as draft_id,
            count(*) filter (where i.lifecycle <> 'void') as live
          from invoices i where i.organization_id = j.organization_id and i.job_id = j.id
        ) b on true
        where j.organization_id = ${org} and j.status = 'completed'
          and (coalesce(b.live, 0) = 0 or j.total_minor > coalesce(b.issued, 0))`;
    case 'unclosed_visit':
      return sql`select v.id, j.number, j.title, c.display_name as customer_name,
          v.end_at as since, null::bigint as amount_minor, null::text as currency,
          null::uuid as draft_invoice_id, '/app/jobs/' || j.id as path
        from job_visits v
        join jobs j on j.organization_id = v.organization_id and j.id = v.job_id
        join customers c on c.organization_id = j.organization_id and c.id = j.customer_id
        where v.organization_id = ${org} and v.status in ${UNDER_WAY_OR_BOOKED}
          and v.end_at < now() - ${UNCLOSED_AFTER} and j.status <> 'cancelled'`;
    case 'overdue_invoice':
      return sql`select i.id, i.number, i.title, c.display_name as customer_name,
          (i.due_date + 1)::timestamp at time zone o.timezone as since,
          i.total_minor - i.credited_minor - i.paid_minor as amount_minor, i.currency,
          null::uuid as draft_invoice_id, '/app/invoices/' || i.id as path
        from invoices i
        join organizations o on o.id = i.organization_id
        join customers c on c.organization_id = i.organization_id and c.id = i.customer_id
        where i.organization_id = ${org} and i.lifecycle = 'issued'
          and i.total_minor - i.credited_minor - i.paid_minor > 0
          and i.due_date < (now() at time zone o.timezone)::date`;
    case 'quiet_quote':
      return sql`select q.id, q.number, q.title, c.display_name as customer_name,
          q.status_changed_at as since, q.total_minor as amount_minor, q.currency,
          null::uuid as draft_invoice_id, '/app/quotes/' || q.id as path
        from quotes q
        join organizations o on o.id = q.organization_id
        join customers c on c.organization_id = q.organization_id and c.id = q.customer_id
        where q.organization_id = ${org} and q.status = 'sent'
          and q.status_changed_at < now() - ${QUIET_AFTER}
          and q.expiry_date >= (now() at time zone o.timezone)::date`;
    case 'waiting_request':
      return sql`select r.id, r.number, r.title, c.display_name as customer_name,
          case when r.follow_up_on is not null
                 and r.follow_up_on <= (now() at time zone o.timezone)::date
               then r.follow_up_on::timestamp at time zone o.timezone
               else r.created_at end as since,
          null::bigint as amount_minor, null::text as currency,
          null::uuid as draft_invoice_id, '/app/requests/' || r.id as path
        from requests r
        join organizations o on o.id = r.organization_id
        join customers c on c.organization_id = r.organization_id and c.id = r.customer_id
        where r.organization_id = ${org}
          and ((r.status = 'new' and r.created_at < now() - ${WAITING_AFTER})
            or (r.status in ('new', 'contacted', 'qualified', 'quoted')
              and r.follow_up_on <= (now() at time zone o.timezone)::date))`;
    case 'unassigned_visit':
      return sql`select v.id, j.number, j.title, c.display_name as customer_name,
          v.start_at as since, null::bigint as amount_minor, null::text as currency,
          null::uuid as draft_invoice_id, '/app/jobs/' || j.id as path
        from job_visits v
        join jobs j on j.organization_id = v.organization_id and j.id = v.job_id
        join customers c on c.organization_id = j.organization_id and c.id = j.customer_id
        where v.organization_id = ${org} and v.status in ('scheduled', 'dispatched')
          and v.start_at >= now() and v.start_at < now() + ${UNASSIGNED_AHEAD}
          and not exists (select 1 from visit_assignments a
            where a.organization_id = v.organization_id and a.visit_id = v.id
              and a.status <> 'removed')`;
  }
}

/** What a member must hold to see, and act on, each group. Most costly first. */
const GROUPS: { kind: AttentionKind; needs: string[] }[] = [
  { kind: 'unbilled_job', needs: ['job.read', 'invoice.read'] },
  { kind: 'unclosed_visit', needs: ['job.read'] },
  { kind: 'overdue_invoice', needs: ['invoice.read'] },
  { kind: 'quiet_quote', needs: ['quote.read'] },
  { kind: 'waiting_request', needs: ['request.read'] },
  { kind: 'unassigned_visit', needs: ['job.read'] },
];

interface Row extends Record<string, unknown> {
  id: string;
  number: string;
  title: string;
  customer_name: string;
  since: Date | string;
  amount_minor: string | null;
  currency: string | null;
  draft_invoice_id: string | null;
  path: string;
}

const money = (minor: string | bigint, currency: string): MoneyTotal => ({
  currency,
  amount: fromMinor(BigInt(minor), currencyMinorDigits(currency)),
});

/**
 * The loose ends a member can act on, across work, sales and money. Count and totals cover every
 * match; `items` holds the oldest `limit`, so the longest wait comes first.
 */
export async function attention(
  tx: Transaction,
  organizationId: string,
  permissions: ReadonlySet<string>,
  query: AttentionQuery,
): Promise<Attention> {
  const groups: Attention['groups'] = [];
  for (const { kind, needs } of GROUPS) {
    if (query.kind && query.kind !== kind) continue;
    if (!needs.every((p) => permissions.has(p))) continue;
    const base = groupQuery(kind, organizationId);
    const items = await tx.execute<Row>(
      sql`select * from (${base}) g order by g.since asc, g.number asc limit ${query.limit}`,
    );
    if (items.rows.length === 0) continue;
    const sums = await tx.execute<{ currency: string | null; n: number; total: string | null }>(
      sql`select g.currency, count(*)::int as n, sum(g.amount_minor)::text as total
        from (${base}) g group by g.currency order by g.currency`,
    );
    groups.push({
      kind,
      count: sums.rows.reduce((n, r) => n + r.n, 0),
      totals: sums.rows
        .filter((r) => r.currency && r.total !== null)
        .map((r) => money(r.total!, r.currency!)),
      items: items.rows.map((r): AttentionItem => ({
        kind,
        id: r.id,
        number: r.number,
        title: r.title,
        customerName: r.customer_name,
        since: new Date(r.since).toISOString(),
        amount: r.amount_minor !== null && r.currency ? money(r.amount_minor, r.currency) : null,
        draftInvoiceId: r.draft_invoice_id,
        path: r.path,
      })),
    });
  }
  return { asOf: new Date().toISOString(), groups };
}
