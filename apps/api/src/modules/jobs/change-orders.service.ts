import { Inject, Injectable } from '@nestjs/common';
import type { ChangeOrder, CreateChangeOrderInput, DecideChangeOrderInput } from '@fsm/contracts';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  jobChangeOrders,
  jobLineItems,
  jobs,
  recordAuditEvent,
  sql,
  users,
  withTenant,
  type ChangeOrderLineSnapshot,
  type DatabaseHandle,
  type Transaction,
} from '@fsm/database';
import { currencyMinorDigits, formatTotals, fromMinor, isJobEditable } from '@fsm/domain';
import { ApiError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { DATABASE } from '../../database/database.module.js';
import { catalogCosts, totalsOrThrow } from '../quotes/quotes.service.js';

type Row = typeof jobChangeOrders.$inferSelect;

const notFound = () => new ApiError(404, 'change_order_not_found', 'Change order not found.');
const jobNotFound = () => new ApiError(404, 'job_not_found', 'Job not found.');
const conflict = () =>
  new ApiError(
    409,
    'edit_conflict',
    'Someone else changed this change order. Reload to see their changes.',
  );

/**
 * JOB-007: additional work is described and priced on its own and changes the job's billable
 * lines only once approved — by the customer (recorded by staff) or by an explicitly recorded
 * emergency override. Decided change orders are frozen (database trigger).
 */
@Injectable()
export class ChangeOrdersService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  private tx<T>(tenant: TenantContext, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(this.database.db, tenant, fn);
  }

  private audit(
    tx: Transaction,
    tenant: TenantContext,
    action: string,
    jobId: string,
    metadata: Record<string, unknown>,
  ) {
    return recordAuditEvent(tx, {
      organizationId: tenant.organizationId,
      actor: { type: 'user', userId: tenant.userId },
      action,
      entityType: 'job',
      entityId: jobId,
      request: currentRequestContext(),
      metadata,
    });
  }

  private async job(tx: Transaction, tenant: TenantContext, jobId: string, lock = false) {
    const q = tx
      .select({
        id: jobs.id,
        number: jobs.number,
        status: jobs.status,
        currency: jobs.currency,
        taxRate: jobs.taxRate,
      })
      .from(jobs)
      .where(and(eq(jobs.organizationId, tenant.organizationId), eq(jobs.id, jobId)));
    const [job] = lock ? await q.for('update') : await q;
    if (!job) throw jobNotFound();
    return job;
  }

  private async present(
    tx: Transaction,
    tenant: TenantContext,
    rows: Row[],
    currency: string,
  ): Promise<ChangeOrder[]> {
    const ids = [
      ...new Set(rows.flatMap((r) => [r.createdByUserId, r.decidedByUserId]).filter(Boolean)),
    ] as string[];
    const people = ids.length
      ? await tx
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, ids))
      : [];
    const name = (id: string | null) => {
      const p = id ? people.find((x) => x.id === id) : undefined;
      return p ? { id: p.id, name: p.name } : null;
    };
    const digits = currencyMinorDigits(currency);
    const showCost = tenant.permissions.has('service.manage');
    return rows.map((r) => ({
      id: r.id,
      jobId: r.jobId,
      number: r.number,
      title: r.title,
      description: r.description,
      lines: r.lines.map((l, position) => ({
        position,
        catalogItemId: l.catalogItemId,
        itemType: l.itemType,
        name: l.name,
        description: l.description,
        unit: l.unit,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        ...(showCost ? { unitCost: l.unitCost } : {}),
        taxTreatment: l.taxTreatment,
        lineTotal: fromMinor(BigInt(l.lineTotalMinor), digits),
      })),
      totals: {
        subtotal: fromMinor(r.subtotalMinor, digits),
        discount: fromMinor(r.discountMinor, digits),
        tax: fromMinor(r.taxMinor, digits),
        total: fromMinor(r.totalMinor, digits),
      },
      status: r.status,
      approval: r.approval,
      approverName: r.approverName,
      decisionNote: r.decisionNote,
      decidedAt: r.decidedAt?.toISOString() ?? null,
      decidedBy: name(r.decidedByUserId),
      createdBy: name(r.createdByUserId),
      createdAt: r.createdAt.toISOString(),
      version: r.version,
    }));
  }

  list(tenant: TenantContext, jobId: string): Promise<{ data: ChangeOrder[] }> {
    return this.tx(tenant, async (tx) => {
      const job = await this.job(tx, tenant, jobId);
      const rows = await tx
        .select()
        .from(jobChangeOrders)
        .where(
          and(
            eq(jobChangeOrders.organizationId, tenant.organizationId),
            eq(jobChangeOrders.jobId, jobId),
          ),
        )
        .orderBy(desc(jobChangeOrders.number));
      return { data: await this.present(tx, tenant, rows, job.currency) };
    });
  }

  create(
    tenant: TenantContext,
    jobId: string,
    input: CreateChangeOrderInput,
  ): Promise<ChangeOrder> {
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const job = await this.job(tx, tenant, jobId, true);
      if (!isJobEditable(job.status)) {
        throw new ApiError(409, 'job_not_editable', `A ${job.status} job cannot take more work.`);
      }
      const digits = currencyMinorDigits(job.currency);
      const totals = totalsOrThrow(input.lines, job.taxRate, digits, 'change order');
      const costs = await catalogCosts(tx, tenant, input.lines);
      const [{ next }] = (await tx
        .select({ next: sql<number>`coalesce(max(${jobChangeOrders.number}), 0) + 1` })
        .from(jobChangeOrders)
        .where(and(eq(jobChangeOrders.organizationId, org), eq(jobChangeOrders.jobId, jobId)))) as [
        { next: number },
      ];
      const lines: ChangeOrderLineSnapshot[] = input.lines.map((l, i) => ({
        catalogItemId: l.catalogItemId,
        itemType: l.itemType,
        name: l.name,
        description: l.description,
        unit: l.unit,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        unitCost: l.catalogItemId ? (costs.get(l.catalogItemId) ?? null) : null,
        taxTreatment: l.taxTreatment,
        lineTotalMinor: totals.lines[i]!.toString(),
      }));
      const [row] = await tx
        .insert(jobChangeOrders)
        .values({
          organizationId: org,
          jobId,
          number: Number(next),
          title: input.title,
          description: input.description,
          lines,
          subtotalMinor: totals.subtotalMinor,
          discountMinor: totals.discountMinor,
          taxMinor: totals.taxMinor,
          totalMinor: totals.totalMinor,
          createdByUserId: tenant.userId,
        })
        .returning();
      await this.audit(tx, tenant, 'job.change_order_created', jobId, {
        number: job.number,
        changeOrder: row!.number,
        total: formatTotals(totals, digits).total,
      });
      const [presented] = await this.present(tx, tenant, [row!], job.currency);
      return presented!;
    });
  }

  decide(
    tenant: TenantContext,
    jobId: string,
    id: string,
    input: DecideChangeOrderInput,
  ): Promise<ChangeOrder> {
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const job = await this.job(tx, tenant, jobId, true);
      const [before] = await tx
        .select()
        .from(jobChangeOrders)
        .where(
          and(
            eq(jobChangeOrders.organizationId, org),
            eq(jobChangeOrders.jobId, jobId),
            eq(jobChangeOrders.id, id),
          ),
        )
        .for('update');
      if (!before) throw notFound();
      if (before.version !== input.version) throw conflict();
      if (before.status !== 'pending') {
        throw new ApiError(
          409,
          'change_order_decided',
          `This change order is already ${before.status}.`,
        );
      }
      const digits = currencyMinorDigits(job.currency);
      let total: string | undefined;
      if (input.decision === 'approve') {
        if (!isJobEditable(job.status)) {
          throw new ApiError(409, 'job_not_editable', `A ${job.status} job cannot take more work.`);
        }
        total = await this.appendToJob(tx, tenant, job, before.lines, digits);
      }
      const status =
        input.decision === 'approve'
          ? 'approved'
          : input.decision === 'decline'
            ? 'declined'
            : 'cancelled';
      const [row] = await tx
        .update(jobChangeOrders)
        .set({
          status,
          approval: input.decision === 'approve' ? input.approval : null,
          approverName:
            input.decision === 'approve' && input.approval === 'customer'
              ? input.approverName
              : null,
          decisionNote: 'note' in input ? input.note : '',
          decidedAt: sql`now()`,
          decidedByUserId: tenant.userId,
          version: before.version + 1,
        })
        .where(and(eq(jobChangeOrders.organizationId, org), eq(jobChangeOrders.id, id)))
        .returning();
      const action =
        input.decision === 'approve'
          ? input.approval === 'emergency_override'
            ? 'job.change_order_override'
            : 'job.change_order_approved'
          : input.decision === 'decline'
            ? 'job.change_order_declined'
            : 'job.change_order_cancelled';
      await this.audit(tx, tenant, action, jobId, {
        number: job.number,
        changeOrder: before.number,
        ...(input.decision === 'approve'
          ? {
              approval: input.approval,
              ...(input.approval === 'customer' ? { approverName: input.approverName } : {}),
              addedTotal: fromMinor(before.totalMinor, digits),
              jobTotal: total,
            }
          : {}),
        ...('note' in input && input.note ? { note: input.note } : {}),
      });
      const [presented] = await this.present(tx, tenant, [row!], job.currency);
      return presented!;
    });
  }

  /** Adds the approved lines after the job's own and recomputes the job totals. */
  private async appendToJob(
    tx: Transaction,
    tenant: TenantContext,
    job: { id: string; taxRate: string },
    added: ChangeOrderLineSnapshot[],
    digits: number,
  ): Promise<string> {
    const org = tenant.organizationId;
    const existing = await tx
      .select()
      .from(jobLineItems)
      .where(and(eq(jobLineItems.organizationId, org), eq(jobLineItems.jobId, job.id)))
      .orderBy(asc(jobLineItems.position));
    const all = [...existing, ...added];
    const totals = totalsOrThrow(all, job.taxRate, digits, 'job');
    const start = existing.length === 0 ? 0 : existing[existing.length - 1]!.position + 1;
    await tx.insert(jobLineItems).values(
      added.map((l, i) => ({
        organizationId: org,
        jobId: job.id,
        position: start + i,
        catalogItemId: l.catalogItemId,
        itemType: l.itemType,
        name: l.name,
        description: l.description,
        unit: l.unit,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        unitCost: l.unitCost,
        taxTreatment: l.taxTreatment,
        lineTotalMinor: totals.lines[existing.length + i]!,
      })),
    );
    await tx
      .update(jobs)
      .set({
        subtotalMinor: totals.subtotalMinor,
        discountMinor: totals.discountMinor,
        taxMinor: totals.taxMinor,
        totalMinor: totals.totalMinor,
        version: sql`${jobs.version} + 1`,
      })
      .where(and(eq(jobs.organizationId, org), eq(jobs.id, job.id)));
    return formatTotals(totals, digits).total;
  }
}
