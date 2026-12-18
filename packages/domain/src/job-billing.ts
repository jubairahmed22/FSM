/**
 * A job's money at a glance (VIS-031). It is worked out from the job and its invoices, the
 * same records the job and invoice screens use, so a project never keeps a ledger of its own.
 *
 * - Void invoices are left out.
 * - Draft invoices are shown as drafts: they are not billed yet.
 * - "Left to invoice" is the job's value less what issued and draft invoices already bill. A
 *   job's final invoice deducts its progress invoices, so adding the totals bills the job once.
 */
export interface JobBillingInvoice {
  lifecycle: 'draft' | 'issued' | 'void';
  totalMinor: bigint;
  creditedMinor: bigint;
  paidMinor: bigint;
}

export interface JobBillingSummary {
  jobValueMinor: bigint;
  invoicedMinor: bigint;
  draftMinor: bigint;
  creditedMinor: bigint;
  paidMinor: bigint;
  outstandingMinor: bigint;
  leftToInvoiceMinor: bigint;
  /** Issued and draft invoices bill more than the job's current value. */
  overInvoiced: boolean;
}

export function jobBillingSummary(
  jobValueMinor: bigint,
  invoices: readonly JobBillingInvoice[],
): JobBillingSummary {
  let invoicedMinor = 0n;
  let draftMinor = 0n;
  let creditedMinor = 0n;
  let paidMinor = 0n;
  for (const i of invoices) {
    if (i.lifecycle === 'void') continue;
    if (i.lifecycle === 'draft') {
      draftMinor += i.totalMinor;
      continue;
    }
    invoicedMinor += i.totalMinor;
    creditedMinor += i.creditedMinor;
    paidMinor += i.paidMinor;
  }
  const billed = invoicedMinor - creditedMinor + draftMinor;
  const left = jobValueMinor - billed;
  return {
    jobValueMinor,
    invoicedMinor,
    draftMinor,
    creditedMinor,
    paidMinor,
    outstandingMinor: invoicedMinor - creditedMinor - paidMinor,
    leftToInvoiceMinor: left > 0n ? left : 0n,
    overInvoiced: left < 0n,
  };
}
