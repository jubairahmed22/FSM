import {
  and,
  branches,
  currentBranchScope,
  defaultBranchId,
  eq,
  type Transaction,
} from '@fsm/database';
import { ApiError } from '../../common/api-error.js';

/**
 * ORG-005: the branch a new customer joins. A requested branch must be active and inside the
 * caller's branch scope; without one, a scoped member's first branch, else the default branch.
 */
export async function branchForNewCustomer(
  tx: Transaction,
  organizationId: string,
  requested: string | undefined,
): Promise<string> {
  const scope = await currentBranchScope(tx);
  if (requested) {
    const [branch] = await tx
      .select({ id: branches.id, status: branches.status })
      .from(branches)
      .where(and(eq(branches.organizationId, organizationId), eq(branches.id, requested)));
    if (!branch || branch.status !== 'active' || (scope && !scope.includes(branch.id))) {
      throw new ApiError(
        422,
        'branch_unavailable',
        'Choose an active branch you work in for this customer.',
      );
    }
    return branch.id;
  }
  if (scope) {
    const active = await tx
      .select({ id: branches.id, isDefault: branches.isDefault, name: branches.name })
      .from(branches)
      .where(and(eq(branches.organizationId, organizationId), eq(branches.status, 'active')));
    const inScope = active
      .filter((b) => scope.includes(b.id))
      .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name));
    if (inScope[0]) return inScope[0].id;
    throw new ApiError(422, 'branch_unavailable', 'You have no active branch to add customers to.');
  }
  return defaultBranchId(tx, organizationId);
}
