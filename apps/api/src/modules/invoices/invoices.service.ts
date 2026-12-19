import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateInvoiceInput,
  CreateJobInvoiceInput,
  Invoice,
  InvoiceListQuery,
  InvoiceSummary,
  DocumentLineInput,
  RecordPaymentInput,
  RecordRefundInput,
  DecideRefundInput,
  CreateCreditNoteInput,
  UpdateInvoiceInput,
  VoidInvoiceInput,
} from '@fsm/contracts';
import {
  balanceMinor,
  checkCredit,
  checkPayment,
  checkProgress,
  OPEN_REFUND_REQUEST_STATUSES,
  computeTotals,
  currencyMinorDigits,
  formatTotals,
  fromMinor,
  invoiceActions,
  invoiceDisplayStatus,
  isOverdue,
  normalizeDecimal,
  owedMinor,
  progressAmountMinor,
  progressPortions,
  toMinor,
  type DocumentTotals,
  type InvoiceLifecycle,
} from '@fsm/domain';
import {
  allocateDocumentNumber,
  and,
  asc,
  creditNotes,
  customers,
  desc,
  eq,
  inArray,
  invoiceLineItems,
  invoiceLinks,
  invoices,
  isNull,
  jobLineItems,
  jobs,
  jobVisits,
  lt,
  ne,
  or,
  organizations,
  organizationSettings,
  onlinePayments,
  paymentRefunds,
  refundRequests,
  payments,
  quoteDeposits,
  recordAuditEvent,
  serviceLocations,
  sql,
  withTenant,
  type DatabaseHandle,
  type SQL,
  type Transaction,
  customerBranchId,
} from '@fsm/database';
import { ApiError, RequestValidationError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { DATABASE } from '../../database/database.module.js';
import { likeEscape } from '../customers/customer-rules.js';
import { queuePaymentReceipt } from '../payments/payment-notices.js';
import { catalogCosts, totalsOrThrow, validateServiceLocation } from '../quotes/quotes.service.js';
import { RefundsService } from '../payments/refunds.service.js';

export const invoiceNotFound = () => new ApiError(404, 'invoice_not_found', 'Invoice not found.');
export const invoiceConflict = () =>
  new ApiError(
    409,
    'edit_conflict',
    'Someone else changed this invoice while you were working on it. Reload to see their changes.',
  );
const invalid = (path: string, code: string, message: string) =>
  new RequestValidationError([{ path, code, message }]);

/** The organization's calendar date (C-3: overdue is judged in the organization's zone). */
export const orgToday = (organizationId: string) =>
  sql<string>`(now() at time zone (select timezone from organizations where id = ${organizationId}))::date`;

type Row = {
  invoice: typeof invoices.$inferSelect;
  customerName: string;
  jobNumber: string | null;
  today: string;
  createdByName: string | null;
  issuedByName: string | null;
  location: { name: string | null; line1: string; city: string };
};

/** Invoices and payment records (FIN-001…005, JOB-006). */
@Injectable()
export class InvoicesService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(RefundsService) private readonly refunds: RefundsService,
  ) {}

  tx<T>(tenant: TenantContext, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(this.database.db, tenant, fn);
  }

  audit(
    tx: Transaction,
    tenant: TenantContext,
    action: string,
    invoice: { id: string; customerId: string; number: string },
    metadata: Record<string, unknown> = {},
  ) {
    return recordAuditEvent(tx, {
      organizationId: tenant.organizationId,
      actor: { type: 'user', userId: tenant.userId },
      action,
      entityType: 'invoice',
      entityId: invoice.id,
      request: currentRequestContext(),
      // customerId puts the event on the customer's timeline (CRM-003).
      metadata: { customerId: invoice.customerId, number: invoice.number, ...metadata },
    });
  }

  private select(tx: Transaction, organizationId: string) {
    return tx
      .select({
        invoice: invoices,
        customerName: customers.displayName,
        jobNumber: jobs.number,
        today: sql<string>`${orgToday(organizationId)}::text`,
        createdByName: sql<
          string | null
        >`(select u.name from users u where u.id = "invoices"."created_by_user_id")`,
        issuedByName: sql<
          string | null
        >`(select u.name from users u where u.id = "invoices"."issued_by_user_id")`,
        location: {
          name: serviceLocations.name,
          line1: serviceLocations.line1,
          city: serviceLocations.city,
        },
      })
      .from(invoices)
      .innerJoin(customers, eq(customers.id, invoices.customerId))
      .innerJoin(serviceLocations, eq(serviceLocations.id, invoices.serviceLocationId))
      .leftJoin(jobs, eq(jobs.id, invoices.jobId))
      .$dynamic();
  }

  // ---- Reading -------------------------------------------------------------------------------

  list(tenant: TenantContext, query: InvoiceListQuery) {
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const today = orgToday(org);
      const issued = eq(invoices.lifecycle, 'issued');
      // FIN-007: what is owed is the total less credit notes.
      const owed = sql`(${invoices.totalMinor} - ${invoices.creditedMinor})`;
      const unpaid = sql`${invoices.paidMinor} < ${owed}`;
      const credited = sql`${invoices.creditedMinor} > 0 and ${invoices.creditedMinor} >= ${invoices.totalMinor}`;
      const notDue = sql`${invoices.dueDate} >= ${today}`;
      const byStatus: Record<InvoiceListQuery['status'], SQL | undefined> = {
        all: undefined,
        draft: eq(invoices.lifecycle, 'draft'),
        void: eq(invoices.lifecycle, 'void'),
        outstanding: and(issued, unpaid),
        open: or(eq(invoices.lifecycle, 'draft'), and(issued, unpaid)),
        paid: and(issued, sql`${invoices.paidMinor} >= ${owed}`, sql`not (${credited})`),
        credited: and(issued, credited),
        overdue: and(issued, unpaid, sql`${invoices.dueDate} < ${today}`),
        partially_paid: and(issued, unpaid, notDue, sql`${invoices.paidMinor} > 0`),
        issued: and(issued, unpaid, notDue, sql`${invoices.paidMinor} = 0`),
      };
      const conditions: (SQL | undefined)[] = [
        eq(invoices.organizationId, org),
        byStatus[query.status],
      ];
      if (query.customerId) conditions.push(eq(invoices.customerId, query.customerId));
      if (query.jobId) conditions.push(eq(invoices.jobId, query.jobId));
      if (query.q) {
        const pattern = `%${likeEscape(query.q)}%`;
        conditions.push(
          or(
            sql`${invoices.number} ilike ${pattern}`,
            sql`${invoices.title} ilike ${pattern}`,
            sql`${customers.displayName} ilike ${pattern}`,
          ),
        );
      }
      if (query.cursor) {
        if (!/^[0-9a-f-]{36}$/.test(query.cursor)) {
          throw invalid('query.cursor', 'invalid_cursor', 'Invalid cursor');
        }
        conditions.push(lt(invoices.id, query.cursor));
      }
      const rows = await this.select(tx, org)
        .where(and(...conditions))
        .orderBy(desc(invoices.id))
        .limit(query.limit + 1);
      const page = rows.slice(0, query.limit);
      return {
        data: page.map(summary),
        nextCursor: rows.length > query.limit ? page.at(-1)!.invoice.id : null,
      };
    });
  }

  async load(tx: Transaction, tenant: TenantContext, id: string): Promise<Invoice> {
    const org = tenant.organizationId;
    const [row] = await this.select(tx, org).where(
      and(eq(invoices.organizationId, org), eq(invoices.id, id)),
    );
    if (!row) throw invoiceNotFound();
    const lines = await tx
      .select()
      .from(invoiceLineItems)
      .where(and(eq(invoiceLineItems.organizationId, org), eq(invoiceLineItems.invoiceId, id)))
      .orderBy(asc(invoiceLineItems.position));
    const paymentRows = tenant.permissions.has('payment.read')
      ? await tx
          .select({
            payment: payments,
            recordedByName: sql<
              string | null
            >`(select u.name from users u where u.id = "payments"."recorded_by_user_id")`,
          })
          .from(payments)
          .where(and(eq(payments.organizationId, org), eq(payments.invoiceId, id)))
          .orderBy(asc(payments.id))
      : [];
    const refundRows = paymentRows.length
      ? await tx
          .select({
            refund: paymentRefunds,
            recordedByName: sql<
              string | null
            >`(select u.name from users u where u.id = "payment_refunds"."recorded_by_user_id")`,
          })
          .from(paymentRefunds)
          .where(and(eq(paymentRefunds.organizationId, org), eq(paymentRefunds.invoiceId, id)))
          .orderBy(asc(paymentRefunds.createdAt), asc(paymentRefunds.id))
      : [];
    const requestRows = paymentRows.length
      ? await tx
          .select({
            request: refundRequests,
            requestedByName: sql<
              string | null
            >`(select u.name from users u where u.id = "refund_requests"."requested_by_user_id")`,
            decidedByName: sql<
              string | null
            >`(select u.name from users u where u.id = "refund_requests"."decided_by_user_id")`,
          })
          .from(refundRequests)
          .where(and(eq(refundRequests.organizationId, org), eq(refundRequests.invoiceId, id)))
          .orderBy(asc(refundRequests.createdAt), asc(refundRequests.id))
      : [];
    const onlineIds = paymentRows
      .map((p) => p.payment.onlinePaymentId)
      .filter((v): v is string => Boolean(v));
    const onlineRows = onlineIds.length
      ? await tx
          .select({ id: onlinePayments.id, provider: onlinePayments.provider })
          .from(onlinePayments)
          .where(and(eq(onlinePayments.organizationId, org), inArray(onlinePayments.id, onlineIds)))
      : [];
    const creditRows = await tx
      .select({
        note: creditNotes,
        createdByName: sql<
          string | null
        >`(select u.name from users u where u.id = "credit_notes"."created_by_user_id")`,
      })
      .from(creditNotes)
      .where(and(eq(creditNotes.organizationId, org), eq(creditNotes.invoiceId, id)))
      .orderBy(asc(creditNotes.sequence));
    const [link] = await tx
      .select({ createdAt: invoiceLinks.createdAt, lastUsedAt: invoiceLinks.lastUsedAt })
      .from(invoiceLinks)
      .where(
        and(
          eq(invoiceLinks.organizationId, org),
          eq(invoiceLinks.invoiceId, id),
          isNull(invoiceLinks.revokedAt),
        ),
      )
      .orderBy(desc(invoiceLinks.id))
      .limit(1);
    const i = row.invoice;
    const digits = currencyMinorDigits(i.currency);
    const showCost = tenant.permissions.has('service.manage');
    return {
      ...summary(row),
      serviceLocation: {
        id: i.serviceLocationId,
        label: [row.location.name, row.location.line1, row.location.city]
          .filter(Boolean)
          .join(', '),
      },
      taxRate: normalizeDecimal(i.taxRate),
      message: i.message,
      terms: i.terms,
      internalNotes: i.internalNotes,
      totals: formatTotals(
        {
          lines: [],
          subtotalMinor: i.subtotalMinor,
          discountMinor: i.discountMinor,
          taxableMinor: 0n,
          taxMinor: i.taxMinor,
          totalMinor: i.totalMinor,
        },
        digits,
      ),
      lines: lines.map((l) => ({
        id: l.id,
        position: l.position,
        catalogItemId: l.catalogItemId,
        itemType: l.itemType,
        name: l.name,
        description: l.description,
        unit: l.unit,
        quantity: normalizeDecimal(l.quantity),
        unitPrice: normalizeDecimal(l.unitPrice),
        ...(showCost
          ? { unitCost: l.unitCost === null ? null : normalizeDecimal(l.unitCost) }
          : {}),
        taxTreatment: l.taxTreatment,
        lineTotal: fromMinor(l.lineTotalMinor, digits),
      })),
      payments: paymentRows.map(({ payment: p, recordedByName }) => {
        const refunds = refundRows.filter((r) => r.refund.paymentId === p.id);
        const refunded = refunds.reduce((sum, r) => sum + r.refund.amountMinor, 0n);
        const requests = requestRows.filter((r) => r.request.paymentId === p.id);
        const held = requests
          .filter((r) => OPEN_REFUND_REQUEST_STATUSES.includes(r.request.status))
          .reduce((sum, r) => sum + r.request.amountMinor, 0n);
        return {
          id: p.id,
          amount: fromMinor(p.amountMinor, digits),
          method: p.method,
          receivedOn: p.receivedOn,
          reference: p.reference,
          notes: p.notes,
          recordedBy:
            p.recordedByUserId && recordedByName
              ? { id: p.recordedByUserId, name: recordedByName }
              : null,
          createdAt: p.createdAt.toISOString(),
          refunds: refunds.map(({ refund: r, recordedByName: by }) => ({
            id: r.id,
            kind: r.kind,
            amount: fromMinor(r.amountMinor, digits),
            method: r.method,
            refundedOn: r.refundedOn,
            reason: r.reason,
            reference: r.reference,
            recordedBy: r.recordedByUserId && by ? { id: r.recordedByUserId, name: by } : null,
            createdAt: r.createdAt.toISOString(),
          })),
          refundable: fromMinor(p.amountMinor - refunded - held, digits),
          onlineProvider: onlineRows.find((o) => o.id === p.onlinePaymentId)?.provider ?? null,
          refundRequests: requests.map(({ request: r, requestedByName, decidedByName }) => ({
            id: r.id,
            kind: r.kind,
            amount: fromMinor(r.amountMinor, digits),
            method: r.method,
            channel: r.channel,
            status: r.status,
            refundedOn: r.refundedOn,
            reason: r.reason,
            reference: r.reference,
            failureReason: r.failureReason,
            requestedBy:
              r.requestedByUserId && requestedByName
                ? { id: r.requestedByUserId, name: requestedByName }
                : null,
            decidedBy:
              r.decidedByUserId && decidedByName
                ? { id: r.decidedByUserId, name: decidedByName }
                : null,
            decidedAt: r.decidedAt?.toISOString() ?? null,
            decisionNote: r.decisionNote,
            createdAt: r.createdAt.toISOString(),
            allowedActions: refundRequestActions(tenant, r),
          })),
        };
      }),
      creditNotes: creditRows.map(({ note: c, createdByName }) => ({
        id: c.id,
        number: c.number,
        amount: fromMinor(c.amountMinor, digits),
        issuedOn: c.issuedOn,
        reason: c.reason,
        createdBy:
          c.createdByUserId && createdByName
            ? { id: c.createdByUserId, name: createdByName }
            : null,
        createdAt: c.createdAt.toISOString(),
      })),
      allowedActions: invoiceActions(
        i.lifecycle as InvoiceLifecycle,
        i.paidMinor,
        i.totalMinor,
        i.creditedMinor,
      ),
      issuedAt: i.issuedAt?.toISOString() ?? null,
      issuedBy:
        i.issuedByUserId && row.issuedByName
          ? { id: i.issuedByUserId, name: row.issuedByName }
          : null,
      voidedAt: i.voidedAt?.toISOString() ?? null,
      voidReason: i.voidReason,
      firstViewedAt: i.firstViewedAt?.toISOString() ?? null,
      lastViewedAt: i.lastViewedAt?.toISOString() ?? null,
      link: link
        ? {
            createdAt: link.createdAt.toISOString(),
            lastUsedAt: link.lastUsedAt?.toISOString() ?? null,
          }
        : null,
      createdBy:
        i.createdByUserId && row.createdByName
          ? { id: i.createdByUserId, name: row.createdByName }
          : null,
      version: i.version,
      updatedAt: i.updatedAt.toISOString(),
    };
  }

  get(tenant: TenantContext, id: string) {
    return this.tx(tenant, (tx) => this.load(tx, tenant, id));
  }

  /** Locks the invoice row for the rest of the transaction, then loads it. */
  async lockAndLoad(tx: Transaction, tenant: TenantContext, id: string) {
    const [locked] = await tx
      .select({ id: invoices.id })
      .from(invoices)
      .where(and(eq(invoices.organizationId, tenant.organizationId), eq(invoices.id, id)))
      .for('update');
    if (!locked) throw invoiceNotFound();
    return this.load(tx, tenant, id);
  }

  // ---- Writing -------------------------------------------------------------------------------

  private async replaceLines(
    tx: Transaction,
    tenant: TenantContext,
    invoiceId: string,
    lines: readonly DocumentLineInput[],
    totals: DocumentTotals,
    costs?: Map<number, string | null>,
  ) {
    const catalog = await catalogCosts(tx, tenant, lines);
    await tx
      .delete(invoiceLineItems)
      .where(
        and(
          eq(invoiceLineItems.organizationId, tenant.organizationId),
          eq(invoiceLineItems.invoiceId, invoiceId),
        ),
      );
    if (lines.length === 0) return;
    await tx.insert(invoiceLineItems).values(
      lines.map((line, position) => ({
        ...line,
        organizationId: tenant.organizationId,
        invoiceId,
        position,
        unitCost:
          costs?.get(position) ??
          (line.catalogItemId ? (catalog.get(line.catalogItemId) ?? null) : null),
        lineTotalMinor: totals.lines[position]!,
      })),
    );
  }

  private async defaults(tx: Transaction, tenant: TenantContext) {
    const [org] = await tx
      .select({
        currency: organizations.defaultCurrency,
        taxRate: organizationSettings.defaultTaxRate,
        today: sql<string>`(now() at time zone ${organizations.timezone})::date::text`,
        due: sql<string>`((now() at time zone ${organizations.timezone})::date + ${organizationSettings.invoiceDueDays})::text`,
      })
      .from(organizations)
      .innerJoin(organizationSettings, eq(organizationSettings.organizationId, organizations.id))
      .where(eq(organizations.id, tenant.organizationId));
    return org!;
  }

  private async insert(
    tx: Transaction,
    tenant: TenantContext,
    values: {
      customerId: string;
      serviceLocationId: string;
      jobId: string | null;
      visitId: string | null;
      title: string;
      message: string;
      terms: string;
      internalNotes: string;
      taxRate?: string;
      dueDate?: string;
      lines: DocumentLineInput[];
      costs?: Map<number, string | null>;
      progress?: boolean;
    },
  ) {
    const d = await this.defaults(tx, tenant);
    const dueDate = values.dueDate ?? d.due;
    if (dueDate < d.today) {
      throw invalid('body.dueDate', 'due_in_past', 'The due date must be today or later');
    }
    const taxRate = values.taxRate ?? normalizeDecimal(d.taxRate);
    const totals = totalsOrThrow(values.lines, taxRate, currencyMinorDigits(d.currency), 'invoice');
    const number = await allocateDocumentNumber(tx, tenant.organizationId, 'invoice');
    const [row] = await tx
      .insert(invoices)
      .values({
        organizationId: tenant.organizationId,
        branchId: await customerBranchId(tx, tenant.organizationId, values.customerId),
        number,
        customerId: values.customerId,
        serviceLocationId: values.serviceLocationId,
        jobId: values.jobId,
        visitId: values.visitId,
        progress: values.progress ?? false,
        title: values.title,
        message: values.message,
        terms: values.terms,
        internalNotes: values.internalNotes,
        currency: d.currency,
        dueDate,
        taxRate,
        subtotalMinor: totals.subtotalMinor,
        discountMinor: totals.discountMinor,
        taxMinor: totals.taxMinor,
        totalMinor: totals.totalMinor,
        createdByUserId: tenant.userId,
      })
      .returning({ id: invoices.id });
    await this.replaceLines(tx, tenant, row!.id, values.lines, totals, values.costs);
    await this.audit(
      tx,
      tenant,
      'invoice.created',
      { id: row!.id, customerId: values.customerId, number },
      values.jobId ? { jobId: values.jobId, visitId: values.visitId } : {},
    );
    return row!.id;
  }

  create(tenant: TenantContext, input: CreateInvoiceInput): Promise<Invoice> {
    return this.tx(tenant, async (tx) => {
      const [customer] = await tx
        .select({ status: customers.status })
        .from(customers)
        .where(
          and(
            eq(customers.organizationId, tenant.organizationId),
            eq(customers.id, input.customerId),
          ),
        );
      if (!customer) throw invalid('body.customerId', 'invalid_customer', 'Choose a customer');
      if (customer.status !== 'active') {
        throw invalid('body.customerId', 'customer_archived', 'This customer is archived');
      }
      await validateServiceLocation(tx, tenant, input.customerId, input.serviceLocationId);
      const id = await this.insert(tx, tenant, { ...input, jobId: null, visitId: null });
      return this.load(tx, tenant, id);
    });
  }

  /**
   * JOB-006: a whole-job invoice starts with the job's lines; a visit invoice starts empty.
   * To avoid billing twice, a whole-job invoice is refused while the job has any invoice, and
   * a visit invoice while the visit or the whole job has one (void invoices do not count).
   */
  createFromJob(
    tenant: TenantContext,
    jobId: string,
    input: CreateJobInvoiceInput,
  ): Promise<Invoice> {
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const [job] = await tx
        .select()
        .from(jobs)
        .where(and(eq(jobs.organizationId, org), eq(jobs.id, jobId)))
        .for('update');
      if (!job) throw new ApiError(404, 'job_not_found', 'Job not found.');
      if (job.status === 'cancelled' || job.status === 'draft') {
        throw new ApiError(409, 'job_not_billable', `A ${job.status} job cannot be invoiced.`);
      }
      let visitLabel: string | null = null;
      if (input.visitId) {
        const visits = await tx
          .select({ id: jobVisits.id, status: jobVisits.status, startAt: jobVisits.startAt })
          .from(jobVisits)
          .where(and(eq(jobVisits.organizationId, org), eq(jobVisits.jobId, jobId)))
          .orderBy(asc(jobVisits.id));
        const index = visits.findIndex((v) => v.id === input.visitId);
        if (index < 0 || visits[index]!.status === 'cancelled') {
          throw invalid('body.visitId', 'invalid_visit', 'Choose one of the job’s visits');
        }
        visitLabel = `visit ${index + 1}`;
      }
      const existing = await tx
        .select({
          id: invoices.id,
          number: invoices.number,
          visitId: invoices.visitId,
          progress: invoices.progress,
          lifecycle: invoices.lifecycle,
          subtotalMinor: invoices.subtotalMinor,
          discountMinor: invoices.discountMinor,
          totalMinor: invoices.totalMinor,
        })
        .from(invoices)
        .where(
          and(
            eq(invoices.organizationId, org),
            eq(invoices.jobId, jobId),
            ne(invoices.lifecycle, 'void'),
          ),
        )
        .orderBy(asc(invoices.number));
      const clashError = (clash: (typeof existing)[number]) => {
        const voidFirst = 'Void it first to invoice again.';
        return new ApiError(
          409,
          'already_invoiced',
          input.visitId && clash.visitId === input.visitId
            ? `This visit is already on invoice ${clash.number}. ${voidFirst}`
            : clash.progress
              ? `This job is billed with progress invoices (${clash.number}); visits cannot be invoiced separately.`
              : clash.visitId
                ? `A visit of this job is already on invoice ${clash.number}; progress invoices cannot be added.`
                : `This job is already on invoice ${clash.number}. ${voidFirst}`,
          { invoiceNumber: clash.number },
        );
      };
      // JOB-006 / FIN-008: a visit invoice clashes with anything for the whole job or that visit;
      // a progress invoice with visit invoices and the final invoice; the final invoice with
      // anything but progress invoices, which it deducts.
      const clash = input.visitId
        ? existing.find((e) => e.visitId === null || e.visitId === input.visitId)
        : input.progress
          ? existing.find((e) => e.visitId !== null || !e.progress)
          : existing.find((e) => !e.progress);
      if (clash) throw clashError(clash);
      const jobLines = input.visitId
        ? []
        : await tx
            .select()
            .from(jobLineItems)
            .where(and(eq(jobLineItems.organizationId, org), eq(jobLineItems.jobId, jobId)))
            .orderBy(asc(jobLineItems.position));
      const asInput = (l: typeof jobLineItems.$inferSelect): DocumentLineInput => ({
        catalogItemId: l.catalogItemId,
        itemType: l.itemType,
        name: l.name,
        description: l.description,
        unit: l.unit,
        quantity: normalizeDecimal(l.quantity),
        unitPrice: normalizeDecimal(l.unitPrice),
        taxTreatment: l.taxTreatment,
      });
      const base = {
        customerId: job.customerId,
        serviceLocationId: job.serviceLocationId,
        jobId,
        visitId: input.visitId,
        message: '',
        terms: job.terms,
        internalNotes: '',
        taxRate: normalizeDecimal(job.taxRate),
        dueDate: input.dueDate,
      };
      if (input.progress) {
        const id = await this.insertProgress(tx, tenant, job, jobLines.map(asInput), existing, {
          progress: input.progress,
          title: input.title,
          base,
        });
        return this.load(tx, tenant, id);
      }
      const progressInvoices = existing.filter((e) => e.progress);
      const draft = progressInvoices.find((e) => e.lifecycle === 'draft');
      if (draft) {
        throw new ApiError(
          409,
          'progress_not_issued',
          `Issue or void progress invoice ${draft.number} before the final invoice.`,
          { invoiceNumber: draft.number },
        );
      }
      // FIN-008: the final invoice repeats the job's lines and deducts each progress invoice,
      // line by line with the same tax treatment, so the job is billed once.
      const deductions: DocumentLineInput[] = [];
      if (progressInvoices.length) {
        const progressLines = await tx
          .select({
            invoiceId: invoiceLineItems.invoiceId,
            unitPrice: invoiceLineItems.unitPrice,
            quantity: invoiceLineItems.quantity,
            taxTreatment: invoiceLineItems.taxTreatment,
            position: invoiceLineItems.position,
          })
          .from(invoiceLineItems)
          .where(
            and(
              eq(invoiceLineItems.organizationId, org),
              inArray(
                invoiceLineItems.invoiceId,
                progressInvoices.map((e) => e.id),
              ),
            ),
          )
          .orderBy(asc(invoiceLineItems.position));
        for (const e of progressInvoices) {
          for (const l of progressLines.filter((x) => x.invoiceId === e.id)) {
            deductions.push({
              catalogItemId: null,
              itemType: 'discount',
              name: `Less progress invoice ${e.number}`,
              description: '',
              unit: 'each',
              quantity: normalizeDecimal(l.quantity),
              unitPrice: normalizeDecimal(l.unitPrice),
              taxTreatment: l.taxTreatment,
            });
          }
        }
        const check = computeTotals(
          [...jobLines.map(asInput), ...deductions],
          base.taxRate,
          currencyMinorDigits(job.currency),
        );
        if (!check.ok) {
          throw new ApiError(
            409,
            'progress_exceeds_job',
            'The progress invoices add up to more than the job is now worth. Void or credit one first.',
          );
        }
      }
      const id = await this.insert(tx, tenant, {
        ...base,
        title: input.title ?? (visitLabel ? `${job.title} (${visitLabel})` : job.title),
        lines: [...jobLines.map(asInput), ...deductions],
        costs: new Map(jobLines.map((l, i) => [i, l.unitCost])),
      });
      return this.load(tx, tenant, id);
    });
  }

  /** FIN-008: one or two lines (taxable and exempt parts) for a share of the job's value. */
  private async insertProgress(
    tx: Transaction,
    tenant: TenantContext,
    job: typeof jobs.$inferSelect,
    jobLines: DocumentLineInput[],
    existing: {
      progress: boolean;
      subtotalMinor: bigint;
      discountMinor: bigint;
      totalMinor: bigint;
    }[],
    options: {
      progress: NonNullable<CreateJobInvoiceInput['progress']>;
      title: string | undefined;
      base: Omit<Parameters<InvoicesService['insert']>[2], 'title' | 'lines'>;
    },
  ): Promise<string> {
    const org = tenant.organizationId;
    const digits = currencyMinorDigits(job.currency);
    const jobTotals = computeTotals(jobLines, options.base.taxRate ?? '0', digits);
    if (!jobTotals.ok || jobTotals.totals.totalMinor === 0n) {
      throw new ApiError(409, 'job_has_no_value', 'Price the job before billing progress.');
    }
    const t = jobTotals.totals;
    const value = {
      netMinor: t.subtotalMinor - t.discountMinor,
      taxableMinor: t.taxableMinor,
      totalMinor: t.totalMinor,
    };
    const p = options.progress;
    const field = p.type === 'percent' ? 'body.progress.percent' : 'body.progress.amount';
    let amountMinor: bigint;
    if (p.type === 'percent') {
      amountMinor = progressAmountMinor(p.percent, value);
    } else {
      if ((p.amount.split('.')[1]?.length ?? 0) > digits) {
        throw invalid(
          field,
          'invalid_amount',
          digits === 0 ? 'Enter a whole amount' : `Use at most ${digits} decimal places`,
        );
      }
      amountMinor = toMinor(p.amount, digits);
    }
    const portions = progressPortions(amountMinor, value);
    const label =
      p.type === 'percent'
        ? `Progress billing: ${normalizeDecimal(p.percent)}% of job ${job.number}`
        : `Progress billing on job ${job.number}`;
    const both = portions.taxableMinor > 0n && portions.exemptMinor > 0n;
    const lines: DocumentLineInput[] = (
      [
        ['taxable', portions.taxableMinor],
        ['exempt', portions.exemptMinor],
      ] as const
    )
      .filter(([, amount]) => amount > 0n)
      .map(([taxTreatment, amount]) => ({
        catalogItemId: null,
        itemType: 'service',
        name: label,
        description: both ? (taxTreatment === 'taxable' ? 'Taxable part' : 'Non-taxable part') : '',
        unit: 'each',
        quantity: '1',
        unitPrice: fromMinor(amount, digits),
        taxTreatment,
      }));
    const own = computeTotals(lines, options.base.taxRate ?? '0', digits);
    const billed = existing.filter((e) => e.progress);
    const [deposit] = job.quoteId
      ? await tx
          .select({ amountMinor: quoteDeposits.amountMinor })
          .from(quoteDeposits)
          .where(
            and(
              eq(quoteDeposits.organizationId, org),
              eq(quoteDeposits.quoteId, job.quoteId),
              isNull(quoteDeposits.appliedInvoiceId),
            ),
          )
      : [];
    const check = checkProgress(amountMinor, {
      job: value,
      billedNetMinor: billed.reduce((sum, e) => sum + e.subtotalMinor - e.discountMinor, 0n),
      billedTotalMinor:
        billed.reduce((sum, e) => sum + e.totalMinor, 0n) + (own.ok ? own.totals.totalMinor : 0n),
      depositMinor: deposit?.amountMinor ?? 0n,
    });
    if (!check.ok) {
      const remaining = fromMinor(check.remainingMinor > 0n ? check.remainingMinor : 0n, digits);
      throw invalid(
        field,
        check.code,
        check.code === 'amount_not_positive'
          ? 'Enter an amount above zero'
          : check.code === 'exceeds_job_value'
            ? `At most ${remaining} (before tax) of the job is left to bill`
            : 'That leaves too little on the final invoice for the deposit already received',
      );
    }
    return this.insert(tx, tenant, {
      ...options.base,
      title: options.title ?? `${job.title} (progress ${billed.length + 1})`,
      lines,
      progress: true,
    });
  }

  update(tenant: TenantContext, id: string, input: UpdateInvoiceInput): Promise<Invoice> {
    return this.tx(tenant, async (tx) => {
      const before = await this.lockAndLoad(tx, tenant, id);
      if (before.lifecycle !== 'draft') {
        throw new ApiError(
          409,
          'invoice_not_editable',
          'Issued invoices cannot be changed. Void it and create a new one.',
        );
      }
      if (before.version !== input.version) throw invoiceConflict();
      const { version, lines, ...changes } = input;
      if (changes.serviceLocationId && changes.serviceLocationId !== before.serviceLocation.id) {
        await validateServiceLocation(tx, tenant, before.customer.id, changes.serviceLocationId);
      }
      if (changes.dueDate) {
        const [{ today }] = (
          await tx.execute<{ today: string }>(
            sql`select ${orgToday(tenant.organizationId)}::text as today`,
          )
        ).rows as [{ today: string }];
        if (changes.dueDate < today) {
          throw invalid('body.dueDate', 'due_in_past', 'The due date must be today or later');
        }
      }
      const finalLines: DocumentLineInput[] =
        lines ??
        before.lines.map((l) => ({
          catalogItemId: l.catalogItemId,
          itemType: l.itemType,
          name: l.name,
          description: l.description,
          unit: l.unit,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          taxTreatment: l.taxTreatment,
        }));
      const totals = totalsOrThrow(
        finalLines,
        changes.taxRate ?? before.taxRate,
        currencyMinorDigits(before.currency),
        'invoice',
      );
      const [row] = await tx
        .update(invoices)
        .set({
          ...changes,
          subtotalMinor: totals.subtotalMinor,
          discountMinor: totals.discountMinor,
          taxMinor: totals.taxMinor,
          totalMinor: totals.totalMinor,
          version: sql`${invoices.version} + 1`,
        })
        .where(
          and(
            eq(invoices.organizationId, tenant.organizationId),
            eq(invoices.id, id),
            eq(invoices.version, version),
          ),
        )
        .returning({ id: invoices.id });
      if (!row) throw invoiceConflict();
      if (lines) await this.replaceLines(tx, tenant, id, lines, totals);
      await this.audit(tx, tenant, 'invoice.updated', ids(before), {
        changed: [...Object.keys(changes), ...(lines ? ['lines'] : [])],
        total: formatTotals(totals, currencyMinorDigits(before.currency)).total,
      });
      return this.load(tx, tenant, id);
    });
  }

  void(tenant: TenantContext, id: string, input: VoidInvoiceInput): Promise<Invoice> {
    return this.tx(tenant, async (tx) => {
      const before = await this.lockAndLoad(tx, tenant, id);
      if (before.version !== input.version) throw invoiceConflict();
      if (!before.allowedActions.includes('void')) {
        throw new ApiError(
          409,
          'invalid_transition',
          before.lifecycle === 'void'
            ? 'This invoice is already void.'
            : 'An invoice with payments or credit notes cannot be voided. Reverse the payments first; credit notes stay on the record.',
        );
      }
      // FIN-008: a final invoice deducts the job's progress invoices; voiding one of them now
      // would leave that part of the job unbilled.
      if (before.progress && before.job) {
        const [final] = await tx
          .select({ number: invoices.number })
          .from(invoices)
          .where(
            and(
              eq(invoices.organizationId, tenant.organizationId),
              eq(invoices.jobId, before.job.id),
              eq(invoices.progress, false),
              isNull(invoices.visitId),
              ne(invoices.lifecycle, 'void'),
            ),
          );
        if (final) {
          throw new ApiError(
            409,
            'progress_in_final',
            `Final invoice ${final.number} deducts this progress invoice. Void the final invoice first, or issue a credit note.`,
            { invoiceNumber: final.number },
          );
        }
      }
      await tx
        .update(invoices)
        .set({
          lifecycle: 'void',
          voidReason: input.reason,
          voidedAt: sql`now()`,
          version: sql`${invoices.version} + 1`,
        })
        .where(and(eq(invoices.organizationId, tenant.organizationId), eq(invoices.id, id)));
      await revokeInvoiceLinks(tx, tenant.organizationId, id);
      await this.audit(tx, tenant, 'invoice.voided', ids(before), {
        from: before.lifecycle,
        reason: input.reason,
      });
      return this.load(tx, tenant, id);
    });
  }

  /** FIN-003/005: a manual payment, idempotent by the browser's key, never above the balance. */
  recordPayment(tenant: TenantContext, id: string, input: RecordPaymentInput): Promise<Invoice> {
    return this.tx(tenant, async (tx) => {
      const before = await this.lockAndLoad(tx, tenant, id);
      const [replay] = await tx
        .select({ invoiceId: payments.invoiceId })
        .from(payments)
        .where(
          and(
            eq(payments.organizationId, tenant.organizationId),
            eq(payments.idempotencyKey, input.idempotencyKey),
          ),
        );
      if (replay) {
        if (replay.invoiceId !== id) {
          throw new ApiError(409, 'idempotency_conflict', 'This payment was already recorded.');
        }
        return before;
      }
      const digits = currencyMinorDigits(before.currency);
      if (
        !/^\d+(\.\d+)?$/.test(input.amount) ||
        (input.amount.split('.')[1]?.length ?? 0) > digits
      ) {
        throw invalid(
          'body.amount',
          'invalid_amount',
          digits === 0 ? 'Enter a whole amount' : `Use at most ${digits} decimal places`,
        );
      }
      const amountMinor = toMinor(input.amount, digits);
      const [{ today }] = (
        await tx.execute<{ today: string }>(
          sql`select ${orgToday(tenant.organizationId)}::text as today`,
        )
      ).rows as [{ today: string }];
      if (input.receivedOn > today) {
        throw invalid(
          'body.receivedOn',
          'date_in_future',
          'The payment date cannot be in the future',
        );
      }
      const totalMinor = owedMinor(toMinor(before.total, digits), toMinor(before.credited, digits));
      const paidMinor = toMinor(before.paid, digits);
      const check = checkPayment(before.lifecycle, totalMinor, paidMinor, amountMinor);
      if (!check.ok) {
        if (check.code === 'exceeds_balance') {
          throw invalid(
            'body.amount',
            'exceeds_balance',
            `The most you can record is the balance of ${before.balance}`,
          );
        }
        if (check.code === 'amount_not_positive') {
          throw invalid('body.amount', 'amount_not_positive', 'Enter an amount above zero');
        }
        throw new ApiError(
          409,
          'invoice_not_issued',
          before.lifecycle === 'void'
            ? 'Payments cannot be recorded on a void invoice.'
            : 'Issue the invoice before recording a payment.',
        );
      }
      // The payments_apply trigger raises paid_minor in the same statement.
      await tx.insert(payments).values({
        organizationId: tenant.organizationId,
        invoiceId: id,
        amountMinor,
        currency: before.currency,
        method: input.method,
        receivedOn: input.receivedOn,
        reference: input.reference,
        notes: input.notes,
        idempotencyKey: input.idempotencyKey,
        recordedByUserId: tenant.userId,
      });
      const balance = balanceMinor(totalMinor, paidMinor + amountMinor);
      await this.audit(tx, tenant, 'payment.recorded', ids(before), {
        amount: input.amount,
        method: input.method,
        receivedOn: input.receivedOn,
        balance: fromMinor(balance, digits),
        receiptEmailed: input.sendReceipt
          ? await queuePaymentReceipt(tx, {
              organizationId: tenant.organizationId,
              invoice: {
                id,
                number: before.number,
                title: before.title,
                customerId: before.customer.id,
                currency: before.currency,
                totalMinor: toMinor(before.total, digits),
                creditedMinor: toMinor(before.credited, digits),
                paidMinor,
              },
              amountMinor,
              method: input.method,
              receivedOn: input.receivedOn,
            })
          : false,
      });
      return this.load(tx, tenant, id);
    });
  }

  private async orgTodayText(tx: Transaction, tenant: TenantContext) {
    const [{ today }] = (
      await tx.execute<{ today: string }>(
        sql`select ${orgToday(tenant.organizationId)}::text as today`,
      )
    ).rows as [{ today: string }];
    return today;
  }

  private amountMinor(amount: string, digits: number) {
    if (!/^\d+(\.\d+)?$/.test(amount) || (amount.split('.')[1]?.length ?? 0) > digits) {
      throw invalid(
        'body.amount',
        'invalid_amount',
        digits === 0 ? 'Enter a whole amount' : `Use at most ${digits} decimal places`,
      );
    }
    return toMinor(amount, digits);
  }

  /**
   * FIN-007: money given back on a payment, or a payment taken back. The payment stays; the
   * refund is its own record. Online payments go back through the provider and count once it
   * confirms; refunds at or above the business's approval amount wait for a second person
   * (RefundsService). Idempotent by the browser's key.
   */
  async recordRefund(
    tenant: TenantContext,
    id: string,
    paymentId: string,
    input: RecordRefundInput,
  ): Promise<Invoice> {
    await this.refunds.record(tenant, id, paymentId, input);
    return this.get(tenant, id);
  }

  async approveRefund(
    tenant: TenantContext,
    id: string,
    requestId: string,
    input: DecideRefundInput,
  ) {
    await this.refunds.approve(tenant, id, requestId, input);
    return this.get(tenant, id);
  }

  async rejectRefund(
    tenant: TenantContext,
    id: string,
    requestId: string,
    input: DecideRefundInput,
  ) {
    await this.refunds.reject(tenant, id, requestId, input);
    return this.get(tenant, id);
  }

  async checkRefund(tenant: TenantContext, id: string, requestId: string) {
    await this.refunds.check(tenant, id, requestId);
    return this.get(tenant, id);
  }

  previewRefund(tenant: TenantContext, id: string, paymentId: string) {
    return this.refunds.preview(tenant, id, paymentId);
  }

  /**
   * FIN-007: a credit note lowers what is owed on an issued invoice, which itself stays as
   * issued. Only what is unpaid can be credited; refund a payment first if the customer paid.
   */
  createCreditNote(
    tenant: TenantContext,
    id: string,
    input: CreateCreditNoteInput,
  ): Promise<Invoice> {
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const before = await this.lockAndLoad(tx, tenant, id);
      const [replay] = await tx
        .select({ invoiceId: creditNotes.invoiceId })
        .from(creditNotes)
        .where(
          and(
            eq(creditNotes.organizationId, org),
            eq(creditNotes.idempotencyKey, input.idempotencyKey),
          ),
        );
      if (replay) {
        if (replay.invoiceId !== id) {
          throw new ApiError(409, 'idempotency_conflict', 'This credit note was already issued.');
        }
        return before;
      }
      const digits = currencyMinorDigits(before.currency);
      const amountMinor = this.amountMinor(input.amount, digits);
      const today = await this.orgTodayText(tx, tenant);
      if (input.issuedOn > today) {
        throw invalid('body.issuedOn', 'date_in_future', 'The date cannot be in the future');
      }
      if (before.issueDate && input.issuedOn < before.issueDate) {
        throw invalid(
          'body.issuedOn',
          'before_invoice',
          'The date cannot be before the invoice was issued',
        );
      }
      const check = checkCredit(
        before.lifecycle,
        toMinor(before.total, digits),
        toMinor(before.credited, digits),
        toMinor(before.paid, digits),
        amountMinor,
      );
      if (!check.ok) {
        if (check.code === 'invoice_not_issued') {
          throw new ApiError(
            409,
            'invoice_not_issued',
            before.lifecycle === 'void'
              ? 'A void invoice cannot be credited.'
              : 'Edit the draft instead; credit notes are for issued invoices.',
          );
        }
        throw check.code === 'amount_not_positive'
          ? invalid('body.amount', 'amount_not_positive', 'Enter an amount above zero')
          : invalid(
              'body.amount',
              'exceeds_balance',
              `The most you can credit is the balance of ${before.balance}. Refund a payment first to credit more.`,
            );
      }
      const [{ next }] = (await tx
        .select({ next: sql<number>`coalesce(max(${creditNotes.sequence}), 0) + 1` })
        .from(creditNotes)
        .where(and(eq(creditNotes.organizationId, org), eq(creditNotes.invoiceId, id)))) as [
        { next: number },
      ];
      const number = `${before.number}-C${Number(next)}`;
      // The credit_notes_apply trigger raises credited_minor in the same statement.
      await tx.insert(creditNotes).values({
        organizationId: org,
        invoiceId: id,
        sequence: Number(next),
        number,
        amountMinor,
        currency: before.currency,
        issuedOn: input.issuedOn,
        reason: input.reason,
        idempotencyKey: input.idempotencyKey,
        createdByUserId: tenant.userId,
      });
      await this.audit(tx, tenant, 'invoice.credited', ids(before), {
        creditNote: number,
        amount: fromMinor(amountMinor, digits),
        reason: input.reason,
      });
      return this.load(tx, tenant, id);
    });
  }
}

export function summary(row: Row): InvoiceSummary {
  const i = row.invoice;
  const digits = currencyMinorDigits(i.currency);
  const facts = {
    lifecycle: i.lifecycle as InvoiceLifecycle,
    totalMinor: i.totalMinor,
    paidMinor: i.paidMinor,
    creditedMinor: i.creditedMinor,
    dueDate: i.dueDate,
    today: row.today,
  };
  return {
    id: i.id,
    number: i.number,
    title: i.title,
    lifecycle: i.lifecycle,
    status: invoiceDisplayStatus(facts),
    overdue: isOverdue(facts),
    customer: { id: i.customerId, name: row.customerName },
    job: i.jobId && row.jobNumber ? { id: i.jobId, number: row.jobNumber } : null,
    visitId: i.visitId,
    progress: i.progress,
    currency: i.currency,
    total: fromMinor(i.totalMinor, digits),
    credited: fromMinor(i.creditedMinor, digits),
    paid: fromMinor(i.paidMinor, digits),
    balance: fromMinor(
      i.lifecycle === 'issued'
        ? balanceMinor(owedMinor(i.totalMinor, i.creditedMinor), i.paidMinor)
        : 0n,
      digits,
    ),
    issueDate: i.issueDate,
    dueDate: i.dueDate,
    createdAt: i.createdAt.toISOString(),
  };
}

/** Turns off every active customer link of an invoice. */
export function revokeInvoiceLinks(tx: Transaction, organizationId: string, invoiceId: string) {
  return tx
    .update(invoiceLinks)
    .set({ revokedAt: sql`now()` })
    .where(
      and(
        eq(invoiceLinks.organizationId, organizationId),
        eq(invoiceLinks.invoiceId, invoiceId),
        isNull(invoiceLinks.revokedAt),
      ),
    )
    .returning({ id: invoiceLinks.id });
}

export const ids = (i: Invoice) => ({ id: i.id, customerId: i.customer.id, number: i.number });

/** What the viewer may do with a refund request (FIN-007). */
function refundRequestActions(
  tenant: TenantContext,
  r: typeof refundRequests.$inferSelect,
): ('approve' | 'reject' | 'withdraw' | 'check')[] {
  if (!tenant.permissions.has('payment.refund')) return [];
  const own = r.requestedByUserId === tenant.userId;
  const approver = tenant.permissions.has('payment.refund.approve');
  if (r.status === 'awaiting_approval') {
    if (own) return ['withdraw'];
    return approver ? ['approve', 'reject'] : [];
  }
  return r.status === 'processing' && r.channel === 'provider' ? ['check'] : [];
}
