import type { Quote } from '@fsm/contracts';
import { currencyMinorDigits, normalizeDecimal, toMinor } from '@fsm/domain';
import { eq, organizationSettings, quotes, users, type Transaction } from '@fsm/database';

/**
 * PRD 5.2: a quote needs internal approval when the business set an approval amount and the
 * quote's total reaches it. The approval holds for the version that was approved; any edit
 * raises the version, so the approval has to be given again.
 */
export async function internalApprovalOf(
  tx: Transaction,
  organizationId: string,
  q: typeof quotes.$inferSelect,
): Promise<Quote['internalApproval']> {
  const [settings] = await tx
    .select({ threshold: organizationSettings.quoteApprovalThreshold })
    .from(organizationSettings)
    .where(eq(organizationSettings.organizationId, organizationId));
  const threshold = settings?.threshold ?? null;
  const required =
    threshold !== null && q.totalMinor >= toMinor(threshold, currencyMinorDigits(q.currency));
  const approved = q.internalApprovedVersion !== null && q.internalApprovedVersion === q.version;
  let approvedBy: Quote['internalApproval']['approvedBy'] = null;
  if (approved && q.internalApprovedByUserId) {
    const [u] = await tx
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(eq(users.id, q.internalApprovedByUserId));
    approvedBy = u ?? null;
  }
  return {
    required,
    threshold: threshold === null ? null : normalizeDecimal(threshold),
    approved,
    approvedBy,
    approvedAt: approved ? (q.internalApprovedAt?.toISOString() ?? null) : null,
    requestedAt: approved ? null : (q.internalApprovalRequestedAt?.toISOString() ?? null),
  };
}
