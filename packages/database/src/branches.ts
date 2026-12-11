import { and, eq, sql } from 'drizzle-orm';
import { branches, customers } from './schema/index.js';
import type { Transaction } from './client.js';

/**
 * ORG-005: records follow their customer's branch, so requests, quotes, jobs and invoices keep
 * the branch context they were created in. Falls back to the default branch.
 */
export async function customerBranchId(
  tx: Transaction,
  organizationId: string,
  customerId: string | null,
): Promise<string> {
  if (customerId) {
    const [row] = await tx
      .select({ branchId: customers.branchId })
      .from(customers)
      .where(and(eq(customers.organizationId, organizationId), eq(customers.id, customerId)));
    if (row) return row.branchId;
  }
  return defaultBranchId(tx, organizationId);
}

export async function defaultBranchId(tx: Transaction, organizationId: string): Promise<string> {
  const [branch] = await tx
    .select({ id: branches.id })
    .from(branches)
    .where(and(eq(branches.organizationId, organizationId), eq(branches.isDefault, true)));
  return branch!.id;
}

/** The current member's branch scope (null: every branch), as row-level security sees it. */
export async function currentBranchScope(tx: Transaction): Promise<string[] | null> {
  const result = await tx.execute<{ scope: string[] | null }>(
    sql`select app_branch_scope() as scope`,
  );
  return (result.rows[0]?.scope as string[] | null | undefined) ?? null;
}
