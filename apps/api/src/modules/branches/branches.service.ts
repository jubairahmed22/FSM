import { Inject, Injectable } from '@nestjs/common';
import type { Branch, CreateBranchInput, UpdateBranchInput } from '@fsm/contracts';
import {
  and,
  asc,
  branches,
  currentBranchScope,
  desc,
  eq,
  memberships,
  recordAuditEvent,
  sql,
  withTenant,
  type DatabaseHandle,
  type Transaction,
} from '@fsm/database';
import { ApiError, pgErrorOf } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { DATABASE } from '../../database/database.module.js';

type BranchRow = typeof branches.$inferSelect;

const EDITABLE = [
  'name',
  'timezone',
  'line1',
  'line2',
  'city',
  'region',
  'postalCode',
  'countryCode',
  'workingHours',
  'status',
] as const;

/** Branches (ORG-005): where customers, and the work done for them, belong. */
@Injectable()
export class BranchesService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  list(tenant: TenantContext, status: 'active' | 'archived' | 'all'): Promise<{ data: Branch[] }> {
    return withTenant(this.database.db, tenant, async (tx) => {
      const scope = await currentBranchScope(tx);
      const rows = await tx
        .select()
        .from(branches)
        .where(
          and(
            eq(branches.organizationId, tenant.organizationId),
            status === 'all' ? undefined : eq(branches.status, status),
            scope ? sql`${branches.id} = any(${sql.param(scope)}::uuid[])` : undefined,
          ),
        )
        .orderBy(desc(branches.isDefault), asc(branches.name), asc(branches.id));
      const counts = await scopedCounts(tx, tenant.organizationId);
      return { data: rows.map((r) => toBranch(r, counts.get(r.id) ?? 0)) };
    });
  }

  create(tenant: TenantContext, input: CreateBranchInput): Promise<Branch> {
    return withTenant(this.database.db, tenant, async (tx) => {
      let row: BranchRow;
      try {
        [row] = (await tx
          .insert(branches)
          .values({ organizationId: tenant.organizationId, ...input })
          .returning()) as [BranchRow];
      } catch (error) {
        if (pgErrorOf(error)?.constraint === 'branches_org_name_unique') throw nameTaken();
        throw error;
      }
      await this.audit(tx, tenant, 'branch.created', row.id, { name: row.name });
      return toBranch(row, 0);
    });
  }

  update(tenant: TenantContext, branchId: string, input: UpdateBranchInput): Promise<Branch> {
    return withTenant(this.database.db, tenant, async (tx) => {
      const [before] = await tx
        .select()
        .from(branches)
        .where(and(eq(branches.organizationId, tenant.organizationId), eq(branches.id, branchId)))
        .for('update');
      if (!before) throw new ApiError(404, 'branch_not_found', 'Branch not found.');
      if (before.version !== input.version) {
        throw new ApiError(
          409,
          'version_conflict',
          'Someone else changed this branch. Reload and try again.',
        );
      }
      const changes: Partial<typeof branches.$inferInsert> = {};
      const from: Record<string, unknown> = {};
      const to: Record<string, unknown> = {};
      for (const key of EDITABLE) {
        const next = input[key];
        if (next === undefined) continue;
        if (JSON.stringify(next) === JSON.stringify(before[key])) continue;
        (changes as Record<string, unknown>)[key] = next;
        from[key] = before[key];
        to[key] = next;
      }
      const counts = await scopedCounts(tx, tenant.organizationId);
      if (Object.keys(changes).length === 0) return toBranch(before, counts.get(before.id) ?? 0);
      if (changes.status === 'archived') await this.assertArchivable(tx, tenant, before);
      let row: BranchRow;
      try {
        [row] = (await tx
          .update(branches)
          .set({ ...changes, version: sql`${branches.version} + 1` })
          .where(eq(branches.id, branchId))
          .returning()) as [BranchRow];
      } catch (error) {
        if (pgErrorOf(error)?.constraint === 'branches_org_name_unique') throw nameTaken();
        throw error;
      }
      const action =
        changes.status === 'archived'
          ? 'branch.archived'
          : changes.status === 'active'
            ? 'branch.restored'
            : 'branch.updated';
      await this.audit(tx, tenant, action, branchId, { changed: Object.keys(to), from, to });
      return toBranch(row, counts.get(row.id) ?? 0);
    });
  }

  /** The default branch takes new web leads, and a member's only branch cannot disappear. */
  private async assertArchivable(tx: Transaction, tenant: TenantContext, branch: BranchRow) {
    if (branch.isDefault) {
      throw new ApiError(
        409,
        'default_branch',
        'The default branch cannot be archived. Make another branch the default first.',
      );
    }
    const [stranded] = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .where(
        and(
          eq(memberships.organizationId, tenant.organizationId),
          eq(memberships.status, 'active'),
          sql`${memberships.branchScope} = array[${branch.id}]::uuid[]`,
        ),
      )
      .limit(1);
    if (stranded) {
      throw new ApiError(
        409,
        'branch_in_use',
        'Some team members work only in this branch. Change their branch access first.',
      );
    }
  }

  private audit(
    tx: Transaction,
    tenant: TenantContext,
    action: string,
    branchId: string,
    metadata: Record<string, unknown>,
  ) {
    return recordAuditEvent(tx, {
      organizationId: tenant.organizationId,
      actor: { type: 'user', userId: tenant.userId },
      action,
      entityType: 'branch',
      entityId: branchId,
      request: currentRequestContext(),
      metadata,
    });
  }
}

async function scopedCounts(tx: Transaction, organizationId: string) {
  const rows = await tx
    .select({
      branchId: sql<string>`unnest(${memberships.branchScope})`,
      count: sql<number>`1`,
    })
    .from(memberships)
    .where(and(eq(memberships.organizationId, organizationId), eq(memberships.status, 'active')));
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.branchId, (counts.get(r.branchId) ?? 0) + 1);
  return counts;
}

function nameTaken() {
  return new ApiError(409, 'branch_name_taken', 'Another branch already has this name.');
}

function toBranch(r: BranchRow, scopedMembers: number): Branch {
  return {
    id: r.id,
    name: r.name,
    timezone: r.timezone,
    isDefault: r.isDefault,
    line1: r.line1,
    line2: r.line2,
    city: r.city,
    region: r.region,
    postalCode: r.postalCode,
    countryCode: r.countryCode,
    workingHours: r.workingHours,
    status: r.status,
    scopedMembers,
    version: r.version,
  };
}
