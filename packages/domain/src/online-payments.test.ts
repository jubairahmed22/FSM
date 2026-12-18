import { describe, expect, it } from 'vitest';
import {
  allocateOnlinePayment,
  nextOnlinePaymentStatus,
  onlinePaymentAllocation,
} from './online-payments.js';

describe('[FIN-006] online payment status', () => {
  it('moves a pending attempt to whatever the provider reports, except pending', () => {
    expect(nextOnlinePaymentStatus('pending', 'succeeded')).toEqual({
      status: 'succeeded',
      changed: true,
    });
    expect(nextOnlinePaymentStatus('pending', 'failed')).toEqual({
      status: 'failed',
      changed: true,
    });
    expect(nextOnlinePaymentStatus('pending', 'pending').changed).toBe(false);
  });

  it('never moves a success, and lets a failed attempt still succeed', () => {
    expect(nextOnlinePaymentStatus('succeeded', 'failed')).toEqual({
      status: 'succeeded',
      changed: false,
    });
    expect(nextOnlinePaymentStatus('succeeded', 'succeeded').changed).toBe(false);
    expect(nextOnlinePaymentStatus('failed', 'succeeded')).toEqual({
      status: 'succeeded',
      changed: true,
    });
    expect(nextOnlinePaymentStatus('expired', 'succeeded').changed).toBe(true);
  });

  it('ignores a late event that would move a finished attempt sideways or back', () => {
    expect(nextOnlinePaymentStatus('failed', 'cancelled').changed).toBe(false);
    expect(nextOnlinePaymentStatus('cancelled', 'pending').changed).toBe(false);
  });
});

describe('[FIN-006] applying money received online', () => {
  it('applies all of it when the invoice still owes at least that much', () => {
    expect(
      allocateOnlinePayment({ amountMinor: 5000n, invoiceIssued: true, openBalanceMinor: 8000n }),
    ).toEqual({ allocatedMinor: 5000n, unallocatedMinor: 0n });
  });

  it('applies only what is still owed and keeps the rest unallocated', () => {
    expect(
      allocateOnlinePayment({ amountMinor: 5000n, invoiceIssued: true, openBalanceMinor: 2000n }),
    ).toEqual({ allocatedMinor: 2000n, unallocatedMinor: 3000n });
    expect(
      allocateOnlinePayment({ amountMinor: 5000n, invoiceIssued: true, openBalanceMinor: 0n }),
    ).toEqual({ allocatedMinor: 0n, unallocatedMinor: 5000n });
  });

  it('applies nothing to an invoice that is no longer issued', () => {
    expect(
      allocateOnlinePayment({ amountMinor: 5000n, invoiceIssued: false, openBalanceMinor: 5000n }),
    ).toEqual({ allocatedMinor: 0n, unallocatedMinor: 5000n });
  });

  it('names the allocation state', () => {
    expect(onlinePaymentAllocation(5000n, 0n)).toBe('unallocated');
    expect(onlinePaymentAllocation(5000n, 2000n)).toBe('partially_allocated');
    expect(onlinePaymentAllocation(5000n, 5000n)).toBe('allocated');
  });
});
