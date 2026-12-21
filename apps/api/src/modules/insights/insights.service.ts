import { Inject, Injectable } from '@nestjs/common';
import type { Attention, AttentionQuery } from '@fsm/contracts';
import {
  REPORT_EXPORT_LIMIT,
  REPORT_ROW_LIMIT,
  type Dashboard,
  type DashboardQuery,
  type InvoiceReport,
  type InvoiceReportQuery,
  type JobReport,
  type JobReportQuery,
  type MoneyTotal,
  type QuoteReport,
  type QuoteReportQuery,
  type RequestReport,
  type RequestReportQuery,
  type VisitReport,
  type VisitReportQuery,
} from '@fsm/contracts';
import {
  BOOKED_VISIT_STATUSES,
  currencyMinorDigits,
  fromMinor,
  invoiceDisplayStatus,
  OPEN_JOB_STATUSES,
  OPEN_QUOTE_STATUSES,
  OPEN_REQUEST_STATUSES,
} from '@fsm/domain';
import {
  and,
  asc,
  customers,
  eq,
  inArray,
  invoices,
  jobs,
  jobVisits,
  ne,
  quotes,
  recordAuditEvent,
  requests,
  sql,
  withTenant,
  type DatabaseHandle,
  type SQL,
  type Transaction,
} from '@fsm/database';
import { ApiError } from '../../common/api-error.js';
import { attention } from './attention.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { DATABASE } from '../../database/database.module.js';
import { toCsv } from '../customers/customer-rules.js';

/** The organization's zone and calendar, read once per request. */
interface Calendar {
  timezone: string;
  today: string;
  monthStart: string;
  monthEnd: string;
}

interface Range {
  from?: string;
  to?: string;
}

type Report = 'visits' | 'jobs' | 'quotes' | 'invoices' | 'requests';

const READ_PERMISSION: Record<Report, string> = {
  visits: 'job.read',
  jobs: 'job.read',
  quotes: 'quote.read',
  invoices: 'invoice.read',
  requests: 'request.read',
};

/** Local midnight at the start of `day`, and at the start of the day after `day`. */
const startOfDay = (day: string, tz: string) => sql`((${day}::date)::timestamp at time zone ${tz})`;
const endOfDay = (day: string, tz: string) =>
  sql`(((${day}::date) + 1)::timestamp at time zone ${tz})`;

const inRange = (column: unknown, range: Range, tz: string): SQL[] =>
  range.from && range.to
    ? [sql`${column} >= ${startOfDay(range.from, tz)}`, sql`${column} < ${endOfDay(range.to, tz)}`]
    : [];

const localTime = (column: unknown, tz: string) =>
  sql<string | null>`to_char(${column} at time zone ${tz}, 'YYYY-MM-DD HH24:MI')`;

const count = sql<number>`count(*)::int`;

/** First time the quote went to the customer: when revision 1 was issued. */
const firstSent = sql<Date | null>`(select r.issued_at from quote_revisions r
  where r.organization_id = ${quotes.organizationId} and r.quote_id = ${quotes.id}
    and r.revision = 1)`.mapWith(quotes.statusChangedAt);

const money = (minor: string | bigint, currency: string) =>
  fromMinor(BigInt(minor), currencyMinorDigits(currency));

/**
 * REP-001 / REP-002. Each dashboard figure is counted with the same conditions as the report it
 * links to, so the two always reconcile; exports reuse them too.
 */
@Injectable()
export class InsightsService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  private tx<T>(tenant: TenantContext, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(this.database.db, tenant, fn);
  }

  private async calendar(tx: Transaction, organizationId: string): Promise<Calendar> {
    const result = await tx.execute<{
      timezone: string;
      today: string;
      month_start: string;
      month_end: string;
    }>(sql`select o.timezone,
        (now() at time zone o.timezone)::date::text as today,
        date_trunc('month', now() at time zone o.timezone)::date::text as month_start,
        (date_trunc('month', now() at time zone o.timezone) + interval '1 month'
          - interval '1 day')::date::text as month_end
      from organizations o where o.id = ${organizationId}`);
    const row = result.rows[0]!;
    return {
      timezone: row.timezone,
      today: row.today,
      monthStart: row.month_start,
      monthEnd: row.month_end,
    };
  }

  private require(tenant: TenantContext, report: Report) {
    if (!tenant.permissions.has(READ_PERMISSION[report])) {
      throw new ApiError(403, 'forbidden', 'You do not have permission to see these records.');
    }
  }

  // ---- Filters shared by the dashboard, the reports and the exports ----------------------------

  private visitWhere(org: string, cal: Calendar, q: VisitReportQuery): SQL {
    const c: (SQL | undefined)[] = [eq(jobVisits.organizationId, org)];
    if (q.status === 'active') c.push(ne(jobVisits.status, 'cancelled'));
    else if (q.status === 'open') {
      c.push(inArray(jobVisits.status, ['unscheduled', ...BOOKED_VISIT_STATUSES]));
    } else if (q.status !== 'all') c.push(eq(jobVisits.status, q.status));
    c.push(...inRange(jobVisits.startAt, q, cal.timezone));
    if (q.assignment === 'unassigned') {
      // One active assignment is enough: crews have no required size yet.
      c.push(sql`not exists (select 1 from visit_assignments a
        where a.organization_id = ${jobVisits.organizationId} and a.visit_id = ${jobVisits.id}
          and a.status <> 'removed')`);
    }
    return and(...c)!;
  }

  private jobWhere(org: string, cal: Calendar, q: JobReportQuery): SQL {
    const c: (SQL | undefined)[] = [eq(jobs.organizationId, org)];
    if (q.status === 'open') c.push(inArray(jobs.status, [...OPEN_JOB_STATUSES]));
    else if (q.status !== 'all') c.push(eq(jobs.status, q.status));
    c.push(...inRange(jobs.createdAt, q, cal.timezone));
    return and(...c)!;
  }

  private quoteWhere(org: string, cal: Calendar, q: QuoteReportQuery): SQL {
    const c: (SQL | undefined)[] = [eq(quotes.organizationId, org)];
    if (q.status === 'open') c.push(inArray(quotes.status, [...OPEN_QUOTE_STATUSES]));
    else if (q.status === 'awaiting') c.push(inArray(quotes.status, ['sent', 'changes_requested']));
    else if (q.status === 'won') c.push(inArray(quotes.status, ['approved', 'converted']));
    else if (q.status !== 'all') c.push(eq(quotes.status, q.status));
    c.push(...inRange(firstSent, q, cal.timezone));
    return and(...c)!;
  }

  private requestWhere(org: string, cal: Calendar, q: RequestReportQuery): SQL {
    const c: (SQL | undefined)[] = [eq(requests.organizationId, org)];
    if (q.status === 'open') c.push(inArray(requests.status, [...OPEN_REQUEST_STATUSES]));
    else if (q.status === 'converted') c.push(eq(requests.status, 'converted'));
    else if (q.status === 'lost') c.push(inArray(requests.status, ['declined', 'closed']));
    if (q.source) c.push(eq(requests.source, q.source));
    if (q.followUp === 'overdue') c.push(this.requestOverdue(cal));
    c.push(...inRange(requests.createdAt, q, cal.timezone));
    return and(...c)!;
  }

  /** REQ-005: open, with a follow-up date before today. Shared by the report and its export. */
  private requestOverdue(cal: Calendar): SQL {
    return and(
      inArray(requests.status, [...OPEN_REQUEST_STATUSES]),
      sql`${requests.followUpOn} < ${cal.today}::date`,
    )!;
  }

  private invoiceWhere(org: string, cal: Calendar, q: InvoiceReportQuery): SQL {
    const issued = eq(invoices.lifecycle, 'issued');
    // FIN-007: what is owed is the total less credit notes.
    const owed = sql`(${invoices.totalMinor} - ${invoices.creditedMinor})`;
    const unpaid = sql`${invoices.paidMinor} < ${owed}`;
    const byStatus: Record<InvoiceReportQuery['status'], SQL | undefined> = {
      all: undefined,
      billed: issued,
      outstanding: and(issued, unpaid),
      overdue: and(issued, unpaid, sql`${invoices.dueDate} < ${cal.today}::date`),
      paid: and(issued, sql`${invoices.paidMinor} >= ${owed}`),
      draft: eq(invoices.lifecycle, 'draft'),
      void: eq(invoices.lifecycle, 'void'),
    };
    const c: (SQL | undefined)[] = [eq(invoices.organizationId, org), byStatus[q.status]];
    // The issue date is already the organization's calendar day.
    if (q.from && q.to) {
      c.push(
        sql`${invoices.issueDate} >= ${q.from}::date`,
        sql`${invoices.issueDate} <= ${q.to}::date`,
      );
    }
    return and(...c)!;
  }

  // ---- Aggregates ------------------------------------------------------------------------------

  private async countVisits(tx: Transaction, where: SQL) {
    const [row] = await tx.select({ n: count }).from(jobVisits).where(where);
    return row!.n;
  }

  private async countJobs(tx: Transaction, where: SQL) {
    const [row] = await tx.select({ n: count }).from(jobs).where(where);
    return row!.n;
  }

  private async quoteSums(tx: Transaction, where: SQL) {
    return tx
      .select({
        currency: quotes.currency,
        count,
        total: sql<string>`coalesce(sum(${quotes.totalMinor}), 0)::text`,
      })
      .from(quotes)
      .where(where)
      .groupBy(quotes.currency)
      .orderBy(asc(quotes.currency));
  }

  private async invoiceSums(tx: Transaction, where: SQL) {
    return tx
      .select({
        currency: invoices.currency,
        count,
        // FIN-007: billed after credit notes.
        total: sql<string>`coalesce(sum(${invoices.totalMinor} - ${invoices.creditedMinor}), 0)::text`,
        paid: sql<string>`coalesce(sum(${invoices.paidMinor}), 0)::text`,
        balance: sql<string>`coalesce(sum(greatest(${invoices.totalMinor} - ${invoices.creditedMinor} - ${invoices.paidMinor}, 0)), 0)::text`,
      })
      .from(invoices)
      .where(where)
      .groupBy(invoices.currency)
      .orderBy(asc(invoices.currency));
  }

  // ---- Dashboard (REP-001) ---------------------------------------------------------------------

  /** Loose ends across work, sales and money that the member can act on. */
  attention(tenant: TenantContext, query: AttentionQuery): Promise<Attention> {
    return this.tx(tenant, (tx) => attention(tx, tenant.organizationId, tenant.permissions, query));
  }

  dashboard(tenant: TenantContext, query: DashboardQuery): Promise<Dashboard> {
    const can = (permission: string) => tenant.permissions.has(permission);
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const cal = await this.calendar(tx, org);
      const range = { from: query.from ?? cal.monthStart, to: query.to ?? cal.monthEnd };
      const asOf = new Date().toISOString();

      const work = can('job.read')
        ? {
            scheduledVisits: await this.countVisits(
              tx,
              this.visitWhere(org, cal, { ...range, status: 'active', assignment: 'any' }),
            ),
            unassignedVisits: await this.countVisits(
              tx,
              this.visitWhere(org, cal, { status: 'open', assignment: 'unassigned' }),
            ),
            jobsToSchedule: await this.countJobs(tx, this.jobWhere(org, cal, { status: 'ready' })),
          }
        : null;

      let requestFigures: Dashboard['requests'] = null;
      if (can('request.read')) {
        // The same conditions as the Requests list's "Open" and "New" filters.
        const [row] = await tx
          .select({
            open: sql<number>`(count(*) filter (where ${inArray(requests.status, [...OPEN_REQUEST_STATUSES])}))::int`,
            new: sql<number>`(count(*) filter (where ${requests.status} = 'new'))::int`,
          })
          .from(requests)
          .where(eq(requests.organizationId, org));
        requestFigures = { open: row!.open, new: row!.new };
      }

      let quoteFigures: Dashboard['quotes'] = null;
      if (can('quote.read')) {
        const bucket = async (status: QuoteReportQuery['status'], r: Range = {}) => {
          const sums = await this.quoteSums(tx, this.quoteWhere(org, cal, { ...r, status }));
          return {
            count: sums.reduce((n, s) => n + s.count, 0),
            totals: sums.map((s) => ({ currency: s.currency, amount: money(s.total, s.currency) })),
          };
        };
        const sent = (await bucket('all', range)).count;
        const won = (await bucket('won', range)).count;
        quoteFigures = {
          draft: await bucket('draft'),
          awaiting: await bucket('awaiting'),
          approved: await bucket('approved'),
          sent,
          won,
          approvalRate: sent === 0 ? null : won / sent,
        };
      }

      let invoiceFigures: Dashboard['invoices'] = null;
      if (can('invoice.read')) {
        const bucket = async (
          status: InvoiceReportQuery['status'],
          amount: 'total' | 'balance',
          r: Range = {},
        ) => {
          const sums = await this.invoiceSums(tx, this.invoiceWhere(org, cal, { ...r, status }));
          return {
            count: sums.reduce((n, s) => n + s.count, 0),
            totals: sums.map((s): MoneyTotal => ({
              currency: s.currency,
              amount: money(s[amount], s.currency),
            })),
          };
        };
        invoiceFigures = {
          issued: await bucket('billed', 'total', range),
          outstanding: await bucket('outstanding', 'balance'),
          overdue: await bucket('overdue', 'balance'),
        };
      }

      return {
        range,
        timezone: cal.timezone,
        asOf,
        work,
        requests: requestFigures,
        quotes: quoteFigures,
        invoices: invoiceFigures,
      };
    });
  }

  // ---- Reports (REP-002) -----------------------------------------------------------------------

  private frame(cal: Calendar, q: Range, total: number) {
    return {
      range: q.from && q.to ? { from: q.from, to: q.to } : null,
      timezone: cal.timezone,
      total,
      truncated: total > REPORT_ROW_LIMIT,
    };
  }

  private visitRows(tx: Transaction, where: SQL, cal: Calendar, limit: number) {
    return tx
      .select({
        id: jobVisits.id,
        jobId: jobs.id,
        jobNumber: jobs.number,
        jobTitle: jobs.title,
        customerName: customers.displayName,
        status: jobVisits.status,
        startAt: jobVisits.startAt,
        endAt: jobVisits.endAt,
        startLocal: localTime(jobVisits.startAt, cal.timezone),
        endLocal: localTime(jobVisits.endAt, cal.timezone),
        assignees: sql<string[]>`array(select u.name from visit_assignments a
          join users u on u.id = a.user_id
          where a.organization_id = ${jobVisits.organizationId} and a.visit_id = ${jobVisits.id}
            and a.status <> 'removed' order by u.name)`,
      })
      .from(jobVisits)
      .innerJoin(
        jobs,
        and(eq(jobs.organizationId, jobVisits.organizationId), eq(jobs.id, jobVisits.jobId)),
      )
      .innerJoin(
        customers,
        and(eq(customers.organizationId, jobs.organizationId), eq(customers.id, jobs.customerId)),
      )
      .where(where)
      .orderBy(sql`${jobVisits.startAt} asc nulls last`, asc(jobs.number), asc(jobVisits.id))
      .limit(limit);
  }

  visits(tenant: TenantContext, q: VisitReportQuery): Promise<VisitReport> {
    this.require(tenant, 'visits');
    return this.tx(tenant, async (tx) => {
      const cal = await this.calendar(tx, tenant.organizationId);
      const where = this.visitWhere(tenant.organizationId, cal, q);
      const total = await this.countVisits(tx, where);
      const rows = await this.visitRows(tx, where, cal, REPORT_ROW_LIMIT);
      return {
        ...this.frame(cal, q, total),
        rows: rows.map((r) => ({
          id: r.id,
          jobId: r.jobId,
          jobNumber: r.jobNumber,
          jobTitle: r.jobTitle,
          customerName: r.customerName,
          status: r.status,
          startAt: r.startAt?.toISOString() ?? null,
          endAt: r.endAt?.toISOString() ?? null,
          assignees: r.assignees,
        })),
      };
    });
  }

  private jobRows(tx: Transaction, where: SQL, cal: Calendar, limit: number) {
    return tx
      .select({
        id: jobs.id,
        number: jobs.number,
        title: jobs.title,
        customerName: customers.displayName,
        status: jobs.status,
        priority: jobs.priority,
        createdAt: jobs.createdAt,
        createdLocal: localTime(jobs.createdAt, cal.timezone),
        visitCount: sql<number>`(select count(*)::int from job_visits v
          where v.organization_id = ${jobs.organizationId} and v.job_id = ${jobs.id}
            and v.status <> 'cancelled')`,
      })
      .from(jobs)
      .innerJoin(
        customers,
        and(eq(customers.organizationId, jobs.organizationId), eq(customers.id, jobs.customerId)),
      )
      .where(where)
      .orderBy(asc(jobs.createdAt), asc(jobs.id))
      .limit(limit);
  }

  jobs(tenant: TenantContext, q: JobReportQuery): Promise<JobReport> {
    this.require(tenant, 'jobs');
    return this.tx(tenant, async (tx) => {
      const cal = await this.calendar(tx, tenant.organizationId);
      const where = this.jobWhere(tenant.organizationId, cal, q);
      const total = await this.countJobs(tx, where);
      const rows = await this.jobRows(tx, where, cal, REPORT_ROW_LIMIT);
      return {
        ...this.frame(cal, q, total),
        rows: rows.map((r) => ({
          id: r.id,
          number: r.number,
          title: r.title,
          customerName: r.customerName,
          status: r.status,
          priority: r.priority,
          createdAt: r.createdAt.toISOString(),
          visitCount: r.visitCount,
        })),
      };
    });
  }

  private quoteRows(tx: Transaction, where: SQL, cal: Calendar, limit: number) {
    return tx
      .select({
        id: quotes.id,
        number: quotes.number,
        title: quotes.title,
        customerName: customers.displayName,
        status: quotes.status,
        currency: quotes.currency,
        totalMinor: quotes.totalMinor,
        firstSentAt: firstSent,
        firstSentLocal: localTime(firstSent, cal.timezone),
        expiryDate: quotes.expiryDate,
      })
      .from(quotes)
      .innerJoin(
        customers,
        and(
          eq(customers.organizationId, quotes.organizationId),
          eq(customers.id, quotes.customerId),
        ),
      )
      .where(where)
      .orderBy(sql`${firstSent} asc nulls last`, asc(quotes.number))
      .limit(limit);
  }

  quotes(tenant: TenantContext, q: QuoteReportQuery): Promise<QuoteReport> {
    this.require(tenant, 'quotes');
    return this.tx(tenant, async (tx) => {
      const cal = await this.calendar(tx, tenant.organizationId);
      const where = this.quoteWhere(tenant.organizationId, cal, q);
      const sums = await this.quoteSums(tx, where);
      const total = sums.reduce((n, s) => n + s.count, 0);
      const rows = await this.quoteRows(tx, where, cal, REPORT_ROW_LIMIT);
      return {
        ...this.frame(cal, q, total),
        rows: rows.map((r) => ({
          id: r.id,
          number: r.number,
          title: r.title,
          customerName: r.customerName,
          status: r.status,
          currency: r.currency,
          total: money(r.totalMinor, r.currency),
          firstSentAt: r.firstSentAt?.toISOString() ?? null,
          expiryDate: r.expiryDate,
        })),
        totals: sums.map((s) => ({
          currency: s.currency,
          count: s.count,
          amount: money(s.total, s.currency),
        })),
      };
    });
  }

  private requestRows(tx: Transaction, where: SQL, cal: Calendar, limit: number) {
    return tx
      .select({
        id: requests.id,
        number: requests.number,
        title: requests.title,
        customerName: customers.displayName,
        source: requests.source,
        status: requests.status,
        assigneeName: sql<
          string | null
        >`(select u.name from users u where u.id = ${requests.assigneeUserId})`,
        createdAt: requests.createdAt,
        createdLocal: localTime(requests.createdAt, cal.timezone),
        followUpOn: requests.followUpOn,
        followUpOverdue: sql<boolean>`coalesce(${this.requestOverdue(cal)}, false)`,
      })
      .from(requests)
      .innerJoin(
        customers,
        and(
          eq(customers.organizationId, requests.organizationId),
          eq(customers.id, requests.customerId),
        ),
      )
      .where(where)
      .orderBy(asc(requests.createdAt), asc(requests.number))
      .limit(limit);
  }

  requests(tenant: TenantContext, q: RequestReportQuery): Promise<RequestReport> {
    this.require(tenant, 'requests');
    return this.tx(tenant, async (tx) => {
      const cal = await this.calendar(tx, tenant.organizationId);
      const where = this.requestWhere(tenant.organizationId, cal, q);
      const groups = await tx
        .select({
          source: requests.source,
          count,
          open: sql<number>`count(*) filter (where ${inArray(requests.status, [...OPEN_REQUEST_STATUSES])})::int`,
          converted: sql<number>`count(*) filter (where ${requests.status} = 'converted')::int`,
          lost: sql<number>`count(*) filter (where ${requests.status} in ('declined', 'closed'))::int`,
          followUpsOverdue: sql<number>`count(*) filter (where ${this.requestOverdue(cal)})::int`,
        })
        .from(requests)
        .innerJoin(
          customers,
          and(
            eq(customers.organizationId, requests.organizationId),
            eq(customers.id, requests.customerId),
          ),
        )
        .where(where)
        .groupBy(requests.source)
        .orderBy(sql`count(*) desc`, asc(requests.source));
      const total = groups.reduce((n, g) => n + g.count, 0);
      const rows = await this.requestRows(tx, where, cal, REPORT_ROW_LIMIT);
      return {
        ...this.frame(cal, q, total),
        rows: rows.map((r) => ({
          id: r.id,
          number: r.number,
          title: r.title,
          customerName: r.customerName,
          source: r.source,
          status: r.status,
          assigneeName: r.assigneeName,
          createdAt: r.createdAt.toISOString(),
          followUpOn: r.followUpOn,
          followUpOverdue: r.followUpOverdue,
        })),
        bySource: groups,
      };
    });
  }

  private invoiceRows(tx: Transaction, where: SQL, limit: number) {
    return tx
      .select({
        id: invoices.id,
        number: invoices.number,
        title: invoices.title,
        customerName: customers.displayName,
        lifecycle: invoices.lifecycle,
        currency: invoices.currency,
        totalMinor: invoices.totalMinor,
        paidMinor: invoices.paidMinor,
        creditedMinor: invoices.creditedMinor,
        issueDate: invoices.issueDate,
        dueDate: invoices.dueDate,
      })
      .from(invoices)
      .innerJoin(
        customers,
        and(
          eq(customers.organizationId, invoices.organizationId),
          eq(customers.id, invoices.customerId),
        ),
      )
      .where(where)
      .orderBy(sql`${invoices.issueDate} asc nulls last`, asc(invoices.number))
      .limit(limit);
  }

  private presentInvoice(
    r: Awaited<ReturnType<InsightsService['invoiceRows']>>[number],
    today: string,
  ) {
    const owed = r.totalMinor - r.creditedMinor;
    const balance = owed > r.paidMinor ? owed - r.paidMinor : 0n;
    return {
      id: r.id,
      number: r.number,
      title: r.title,
      customerName: r.customerName,
      status: invoiceDisplayStatus({
        lifecycle: r.lifecycle,
        totalMinor: r.totalMinor,
        paidMinor: r.paidMinor,
        creditedMinor: r.creditedMinor,
        dueDate: r.dueDate,
        today,
      }),
      currency: r.currency,
      total: money(r.totalMinor, r.currency),
      paid: money(r.paidMinor, r.currency),
      balance: money(balance, r.currency),
      issueDate: r.issueDate,
      dueDate: r.dueDate,
    };
  }

  invoices(tenant: TenantContext, q: InvoiceReportQuery): Promise<InvoiceReport> {
    this.require(tenant, 'invoices');
    return this.tx(tenant, async (tx) => {
      const cal = await this.calendar(tx, tenant.organizationId);
      const where = this.invoiceWhere(tenant.organizationId, cal, q);
      const sums = await this.invoiceSums(tx, where);
      const total = sums.reduce((n, s) => n + s.count, 0);
      const rows = await this.invoiceRows(tx, where, REPORT_ROW_LIMIT);
      return {
        ...this.frame(cal, q, total),
        rows: rows.map((r) => this.presentInvoice(r, cal.today)),
        totals: sums.map((s) => ({
          currency: s.currency,
          count: s.count,
          total: money(s.total, s.currency),
          paid: money(s.paid, s.currency),
          balance: money(s.balance, s.currency),
        })),
      };
    });
  }

  // ---- CSV exports -----------------------------------------------------------------------------

  async export(
    tenant: TenantContext,
    report: Report,
    q:
      | VisitReportQuery
      | JobReportQuery
      | QuoteReportQuery
      | InvoiceReportQuery
      | RequestReportQuery,
  ): Promise<{ filename: string; body: string }> {
    if (!tenant.permissions.has('reports.view')) {
      throw new ApiError(403, 'forbidden', 'You do not have permission to see reports.');
    }
    this.require(tenant, report);
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const cal = await this.calendar(tx, org);
      let header: string[];
      let rows: unknown[][];
      const limit = REPORT_EXPORT_LIMIT + 1;
      if (report === 'visits') {
        const found = await this.visitRows(
          tx,
          this.visitWhere(org, cal, q as VisitReportQuery),
          cal,
          limit,
        );
        header = [
          'id',
          'job_number',
          'job_title',
          'customer',
          'status',
          'start',
          'end',
          'timezone',
          'assigned_to',
        ];
        rows = found.map((r) => [
          r.id,
          r.jobNumber,
          r.jobTitle,
          r.customerName,
          r.status,
          r.startLocal,
          r.endLocal,
          cal.timezone,
          r.assignees.join('; '),
        ]);
      } else if (report === 'jobs') {
        const found = await this.jobRows(
          tx,
          this.jobWhere(org, cal, q as JobReportQuery),
          cal,
          limit,
        );
        header = [
          'id',
          'number',
          'title',
          'customer',
          'status',
          'priority',
          'created',
          'timezone',
          'visits',
        ];
        rows = found.map((r) => [
          r.id,
          r.number,
          r.title,
          r.customerName,
          r.status,
          r.priority,
          r.createdLocal,
          cal.timezone,
          r.visitCount,
        ]);
      } else if (report === 'quotes') {
        const found = await this.quoteRows(
          tx,
          this.quoteWhere(org, cal, q as QuoteReportQuery),
          cal,
          limit,
        );
        header = [
          'id',
          'number',
          'title',
          'customer',
          'status',
          'currency',
          'total',
          'first_sent',
          'timezone',
          'expiry_date',
        ];
        rows = found.map((r) => [
          r.id,
          r.number,
          r.title,
          r.customerName,
          r.status,
          r.currency,
          money(r.totalMinor, r.currency),
          r.firstSentLocal,
          cal.timezone,
          r.expiryDate,
        ]);
      } else if (report === 'requests') {
        const found = await this.requestRows(
          tx,
          this.requestWhere(org, cal, q as RequestReportQuery),
          cal,
          limit,
        );
        header = [
          'id',
          'number',
          'title',
          'customer',
          'source',
          'status',
          'assigned_to',
          'received',
          'timezone',
          'follow_up_on',
          'follow_up_overdue',
        ];
        rows = found.map((r) => [
          r.id,
          r.number,
          r.title,
          r.customerName,
          r.source,
          r.status,
          r.assigneeName ?? '',
          r.createdLocal,
          cal.timezone,
          r.followUpOn ?? '',
          r.followUpOverdue ? 'yes' : 'no',
        ]);
      } else {
        const found = await this.invoiceRows(
          tx,
          this.invoiceWhere(org, cal, q as InvoiceReportQuery),
          limit,
        );
        header = [
          'id',
          'number',
          'title',
          'customer',
          'status',
          'currency',
          'total',
          'paid',
          'balance',
          'issue_date',
          'due_date',
        ];
        rows = found.map((r) => {
          const p = this.presentInvoice(r, cal.today);
          return [
            p.id,
            p.number,
            p.title,
            p.customerName,
            p.status,
            p.currency,
            p.total,
            p.paid,
            p.balance,
            p.issueDate,
            p.dueDate,
          ];
        });
      }
      if (rows.length > REPORT_EXPORT_LIMIT) {
        throw new ApiError(
          409,
          'export_too_large',
          `More than ${REPORT_EXPORT_LIMIT.toLocaleString('en')} rows match. Choose a shorter date range.`,
        );
      }
      await recordAuditEvent(tx, {
        organizationId: org,
        actor: { type: 'user', userId: tenant.userId },
        action: 'insights.exported',
        entityType: 'organization',
        entityId: org,
        request: currentRequestContext(),
        metadata: { report, filters: q, rowCount: rows.length },
      });
      const span = q.from && q.to ? `${q.from}-to-${q.to}` : 'all-dates';
      return { filename: `${report}-${span}.csv`, body: toCsv(header, rows) };
    });
  }
}
