import { describe, expect, it } from 'vitest';
import { jobBillingSummary } from './job-billing.js';

const inv = (lifecycle: 'draft' | 'issued' | 'void', total: bigint, paid = 0n, credited = 0n) => ({
  lifecycle,
  totalMinor: total,
  paidMinor: paid,
  creditedMinor: credited,
});

describe('[VIS-031] job billing summary from the shared invoices', () => {
  it('has the whole job left to invoice when nothing is billed', () => {
    expect(jobBillingSummary(100_00n, [])).toMatchObject({
      invoicedMinor: 0n,
      outstandingMinor: 0n,
      leftToInvoiceMinor: 100_00n,
      overInvoiced: false,
    });
  });

  it('adds issued invoices, keeps drafts apart and leaves void ones out', () => {
    const s = jobBillingSummary(100_00n, [
      inv('issued', 30_00n, 30_00n),
      inv('issued', 50_00n, 10_00n),
      inv('draft', 20_00n),
      inv('void', 99_00n),
    ]);
    expect(s).toEqual({
      jobValueMinor: 100_00n,
      invoicedMinor: 80_00n,
      draftMinor: 20_00n,
      creditedMinor: 0n,
      paidMinor: 40_00n,
      outstandingMinor: 40_00n,
      leftToInvoiceMinor: 0n,
      overInvoiced: false,
    });
  });

  it('counts credit notes against what is billed and owed', () => {
    const s = jobBillingSummary(100_00n, [inv('issued', 100_00n, 60_00n, 25_00n)]);
    expect(s.outstandingMinor).toBe(15_00n);
    expect(s.leftToInvoiceMinor).toBe(25_00n);
  });

  it('flags invoices that bill more than the job is worth', () => {
    const s = jobBillingSummary(50_00n, [inv('issued', 60_00n)]);
    expect(s.leftToInvoiceMinor).toBe(0n);
    expect(s.overInvoiced).toBe(true);
  });
});
