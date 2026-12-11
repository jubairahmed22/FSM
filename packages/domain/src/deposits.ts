import { isDecimal, percentOfMinor, toMinor } from './money.js';

/**
 * QUO-007: a deposit asked for on approval. The rule lives on the quote and is frozen into each
 * issued revision; the amount is worked out from the total the customer accepts (QUO-006 options
 * included), so it is always the same for the same approval.
 *
 * - `percent`: the share of the accepted total, rounded half-even to minor units (as tax is).
 * - `fixed`: a set amount, never more than the accepted total.
 */
export type DepositRule =
  { type: 'none' } | { type: 'percent'; percent: string } | { type: 'fixed'; amount: string };

export const DEPOSIT_POLICIES = ['advisory', 'before_job'] as const;
export type DepositPolicy = (typeof DEPOSIT_POLICIES)[number];

export type DepositRuleProblem = 'invalid_percent' | 'invalid_amount';

/** Checks a rule's numbers; null when it is valid. */
export function depositRuleProblem(
  rule: DepositRule,
  minorDigits: number,
): DepositRuleProblem | null {
  if (rule.type === 'percent') {
    if (!isDecimal(rule.percent)) return 'invalid_percent';
    const p = Number(rule.percent);
    if (!(p > 0 && p <= 100) || (rule.percent.split('.')[1]?.length ?? 0) > 2) {
      return 'invalid_percent';
    }
  }
  if (rule.type === 'fixed') {
    if (!isDecimal(rule.amount)) return 'invalid_amount';
    if ((rule.amount.split('.')[1]?.length ?? 0) > minorDigits) return 'invalid_amount';
    if (toMinor(rule.amount, minorDigits) <= 0n) return 'invalid_amount';
  }
  return null;
}

/** The deposit for an accepted total, in minor units; null when none is asked for. */
export function depositMinor(
  rule: DepositRule,
  acceptedTotalMinor: bigint,
  minorDigits: number,
): bigint | null {
  if (rule.type === 'none') return null;
  const amount =
    rule.type === 'percent'
      ? percentOfMinor(acceptedTotalMinor, rule.percent)
      : toMinor(rule.amount, minorDigits);
  return amount < acceptedTotalMinor ? amount : acceptedTotalMinor;
}
