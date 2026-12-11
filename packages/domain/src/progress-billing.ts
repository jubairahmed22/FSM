import { percentOfMinor } from './money.js';

/**
 * Progress invoicing (FIN-008). A progress invoice bills a share of the job's agreed value before
 * tax; the job's final (whole-job) invoice repeats the job's lines and deducts every progress
 * invoice, so the job is billed exactly once.
 *
 * - The amount is split into taxable and exempt parts in the proportion of the job's own taxable
 *   and exempt value, so tax on the progress invoices plus tax on the final invoice equals tax on
 *   the job (up to per-document rounding, D-1).
 * - Progress invoices together never exceed the job's value before tax, and, with a deposit that
 *   is still to be applied to the final invoice, never leave the final invoice below the deposit.
 */
export interface JobValue {
  /** Subtotal less discounts, before tax. */
  netMinor: bigint;
  /** The part of `netMinor` that is taxable. */
  taxableMinor: bigint;
  /** Including tax. */
  totalMinor: bigint;
}

/** A percentage ("30", "12.5") of the job's value before tax, rounded half-even. */
export function progressAmountMinor(percent: string, job: JobValue): bigint {
  return percentOfMinor(job.netMinor, percent);
}

/** Splits a progress amount into taxable and exempt parts in the job's proportions. */
export function progressPortions(
  amountMinor: bigint,
  job: JobValue,
): { taxableMinor: bigint; exemptMinor: bigint } {
  if (job.netMinor <= 0n) return { taxableMinor: 0n, exemptMinor: amountMinor };
  const taxable = job.taxableMinor < 0n ? 0n : job.taxableMinor;
  // Half-even rounding of amount × taxable / net.
  const numerator = amountMinor * taxable;
  let q = numerator / job.netMinor;
  const r = numerator - q * job.netMinor;
  if (r * 2n > job.netMinor || (r * 2n === job.netMinor && q % 2n !== 0n)) q += 1n;
  return { taxableMinor: q, exemptMinor: amountMinor - q };
}

export type ProgressCheck =
  | { ok: true }
  | {
      ok: false;
      code: 'amount_not_positive' | 'exceeds_job_value' | 'leaves_too_little_for_deposit';
      /** What can still be billed before tax. */
      remainingMinor: bigint;
    };

export interface ProgressFacts {
  job: JobValue;
  /** Before tax, of the job's progress invoices that are not void. */
  billedNetMinor: bigint;
  /** Including tax, of the same invoices plus the new one. */
  billedTotalMinor: bigint;
  /** A deposit still to be applied to the final invoice. */
  depositMinor: bigint;
}

export function checkProgress(amountMinor: bigint, f: ProgressFacts): ProgressCheck {
  const remainingMinor = f.job.netMinor - f.billedNetMinor;
  if (amountMinor <= 0n) return { ok: false, code: 'amount_not_positive', remainingMinor };
  if (amountMinor > remainingMinor) {
    return { ok: false, code: 'exceeds_job_value', remainingMinor };
  }
  if (f.billedTotalMinor + f.depositMinor > f.job.totalMinor) {
    return { ok: false, code: 'leaves_too_little_for_deposit', remainingMinor };
  }
  return { ok: true };
}
