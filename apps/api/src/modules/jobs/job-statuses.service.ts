import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateJobCustomStatusInput,
  JobCustomStatus,
  UpdateJobCustomStatusInput,
} from '@fsm/contracts';
import { MAX_CUSTOM_STATUSES_PER_STATUS } from '@fsm/domain';
import {
  and,
  asc,
  eq,
  isNull,
  jobCustomStatuses,
  recordAuditEvent,
  sql,
  withTenant,
  type DatabaseHandle,
  type JobCustomStatus as Row,
  type Transaction,
} from '@fsm/database';
import { ApiError, pgErrorOf } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { DATABASE } from '../../database/database.module.js';

const notFound = () => new ApiError(404, 'custom_status_not_found', 'Custom status not found.');
const nameTaken = () =>
  new ApiError(409, 'name_taken', 'Another custom status already has that name.');
const tooMany = () =>
  new ApiError(
    409,
    'too_many_custom_statuses',
    `A status can have up to ${MAX_CUSTOM_STATUSES_PER_STATUS} custom statuses. Archive one first.`,
  );

const jobCount = sql<number>`(select count(*)::int from jobs j
  where j.organization_id = "job_custom_statuses"."organization_id"
    and j.custom_status_id = "job_custom_statuses"."id")`;

/**
 * CFG-002: the organization's custom job statuses. A custom status belongs to one fixed status
 * for life (a trigger refuses changing it), is renamed or archived rather than removed, and
 * changes are audited with names before and after.
 */
@Injectable()
export class JobStatusesService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  private tx<T>(tenant: TenantContext, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(this.database.db, tenant, fn);
  }

  /** Name clashes surface as 409; the partial unique index is the source of truth. */
  private async named<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (pgErrorOf(error)?.code === '23505') throw nameTaken();
      throw error;
    }
  }

  private present(r: Row, count: number): JobCustomStatus {
    return {
      id: r.id,
      baseStatus: r.baseStatus,
      name: r.name,
      position: r.position,
      archived: r.archivedAt !== null,
      jobCount: count,
      version: r.version,
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  private async one(tx: Transaction, tenant: TenantContext, id: string) {
    const [row] = await tx
      .select({ status: jobCustomStatuses, jobCount })
      .from(jobCustomStatuses)
      .where(
        and(
          eq(jobCustomStatuses.organizationId, tenant.organizationId),
          eq(jobCustomStatuses.id, id),
        ),
      );
    if (!row) throw notFound();
    return this.present(row.status, row.jobCount);
  }

  private async activeCount(tx: Transaction, tenant: TenantContext, base: Row['baseStatus']) {
    const [row] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(jobCustomStatuses)
      .where(
        and(
          eq(jobCustomStatuses.organizationId, tenant.organizationId),
          eq(jobCustomStatuses.baseStatus, base),
          isNull(jobCustomStatuses.archivedAt),
        ),
      );
    return row?.n ?? 0;
  }

  private audit(
    tx: Transaction,
    tenant: TenantContext,
    action: string,
    id: string,
    metadata: Record<string, unknown>,
  ) {
    return recordAuditEvent(tx, {
      organizationId: tenant.organizationId,
      actor: { type: 'user', userId: tenant.userId },
      action,
      entityType: 'job_custom_status',
      entityId: id,
      request: currentRequestContext(),
      metadata,
    });
  }

  list(tenant: TenantContext): Promise<{ data: JobCustomStatus[] }> {
    return this.tx(tenant, async (tx) => {
      const rows = await tx
        .select({ status: jobCustomStatuses, jobCount })
        .from(jobCustomStatuses)
        .where(eq(jobCustomStatuses.organizationId, tenant.organizationId))
        .orderBy(
          asc(jobCustomStatuses.baseStatus),
          asc(jobCustomStatuses.position),
          asc(jobCustomStatuses.createdAt),
        );
      return { data: rows.map((r) => this.present(r.status, r.jobCount)) };
    });
  }

  create(tenant: TenantContext, input: CreateJobCustomStatusInput): Promise<JobCustomStatus> {
    return this.named(() =>
      this.tx(tenant, async (tx) => {
        // Serializes creations so the per-status limit holds.
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext('job_custom_statuses:' || ${tenant.organizationId}))`,
        );
        const count = await this.activeCount(tx, tenant, input.baseStatus);
        if (count >= MAX_CUSTOM_STATUSES_PER_STATUS) throw tooMany();
        const [row] = await tx
          .insert(jobCustomStatuses)
          .values({
            organizationId: tenant.organizationId,
            baseStatus: input.baseStatus,
            name: input.name,
            position: count,
            createdByUserId: tenant.userId,
          })
          .returning();
        await this.audit(tx, tenant, 'job_status.created', row!.id, {
          name: row!.name,
          baseStatus: row!.baseStatus,
        });
        return this.present(row!, 0);
      }),
    );
  }

  update(
    tenant: TenantContext,
    id: string,
    input: UpdateJobCustomStatusInput,
  ): Promise<JobCustomStatus> {
    return this.named(() =>
      this.tx(tenant, async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext('job_custom_statuses:' || ${tenant.organizationId}))`,
        );
        const [before] = await tx
          .select()
          .from(jobCustomStatuses)
          .where(
            and(
              eq(jobCustomStatuses.organizationId, tenant.organizationId),
              eq(jobCustomStatuses.id, id),
            ),
          )
          .for('update');
        if (!before) throw notFound();
        if (before.version !== input.version) {
          throw new ApiError(
            409,
            'version_conflict',
            'Someone else changed this custom status. Reload to see it.',
          );
        }
        const archive = input.archived === undefined ? null : input.archived;
        const wasArchived = before.archivedAt !== null;
        if (archive === false && wasArchived) {
          if (
            (await this.activeCount(tx, tenant, before.baseStatus)) >=
            MAX_CUSTOM_STATUSES_PER_STATUS
          )
            throw tooMany();
        }
        const changes: Partial<Row> = {};
        if (input.name !== undefined && input.name !== before.name) changes.name = input.name;
        if (input.position !== undefined && input.position !== before.position)
          changes.position = input.position;
        const archivedAt =
          archive === null || archive === wasArchived ? undefined : archive ? sql`now()` : null;
        if (Object.keys(changes).length === 0 && archivedAt === undefined) {
          return this.one(tx, tenant, id);
        }
        await tx
          .update(jobCustomStatuses)
          .set({
            ...changes,
            ...(archivedAt !== undefined ? { archivedAt } : {}),
            version: before.version + 1,
          })
          .where(eq(jobCustomStatuses.id, id));
        const action =
          archivedAt === undefined
            ? 'job_status.updated'
            : archive
              ? 'job_status.archived'
              : 'job_status.restored';
        await this.audit(tx, tenant, action, id, {
          name: changes.name ?? before.name,
          baseStatus: before.baseStatus,
          ...(changes.name ? { from: before.name, to: changes.name } : {}),
          ...(changes.position !== undefined ? { position: changes.position } : {}),
        });
        return this.one(tx, tenant, id);
      }),
    );
  }
}
