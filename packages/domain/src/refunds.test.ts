import { describe, expect, it } from 'vitest';
import { nextRefundRequestStatus, refundDecisionAllowed, refundNeedsApproval } from './refunds.js';

describe('[FIN-007] refund approval threshold', () => {
  it('never asks for approval when the business set no threshold (the default)', () => {
    expect(refundNeedsApproval('100000', null)).toBe(false);
  });

  it('asks for approval at or above the threshold only', () => {
    expect(refundNeedsApproval('249.99', '250')).toBe(false);
    expect(refundNeedsApproval('250', '250.00')).toBe(true);
    expect(refundNeedsApproval('1000', '250')).toBe(true);
    expect(refundNeedsApproval('0.5', '0')).toBe(true);
  });
});

describe('[FIN-007] who may decide a refund request', () => {
  const base = { requestedByUserId: 'a', deciderUserId: 'b', deciderCanApprove: true };

  it('needs a second person with the approval permission to approve', () => {
    expect(refundDecisionAllowed({ ...base, decision: 'approve' })).toEqual({ ok: true });
    expect(refundDecisionAllowed({ ...base, decision: 'approve', deciderUserId: 'a' })).toEqual({
      ok: false,
      code: 'own_request',
    });
    expect(
      refundDecisionAllowed({ ...base, decision: 'approve', deciderCanApprove: false }),
    ).toEqual({ ok: false, code: 'not_approver' });
  });

  it('lets the requester withdraw their own request', () => {
    expect(
      refundDecisionAllowed({
        ...base,
        decision: 'reject',
        deciderUserId: 'a',
        deciderCanApprove: false,
      }),
    ).toEqual({ ok: true });
    expect(
      refundDecisionAllowed({ ...base, decision: 'reject', deciderCanApprove: false }),
    ).toEqual({ ok: false, code: 'not_approver' });
  });
});

describe('[FIN-007] provider refund status', () => {
  it('records the refund only once the provider confirms it', () => {
    expect(nextRefundRequestStatus('processing', 'pending').changed).toBe(false);
    expect(nextRefundRequestStatus('processing', 'succeeded')).toEqual({
      changed: true,
      status: 'succeeded',
      effect: 'record',
    });
    expect(nextRefundRequestStatus('processing', 'failed')).toEqual({
      changed: true,
      status: 'failed',
      effect: 'none',
    });
  });

  it('puts the money back when a succeeded refund later fails', () => {
    expect(nextRefundRequestStatus('succeeded', 'failed')).toEqual({
      changed: true,
      status: 'failed',
      effect: 'return',
    });
  });

  it('ignores late, repeated and out-of-order reports', () => {
    expect(nextRefundRequestStatus('succeeded', 'succeeded').changed).toBe(false);
    expect(nextRefundRequestStatus('succeeded', 'pending').changed).toBe(false);
    expect(nextRefundRequestStatus('failed', 'succeeded').changed).toBe(false);
    expect(nextRefundRequestStatus('awaiting_approval', 'succeeded').changed).toBe(false);
    expect(nextRefundRequestStatus('rejected', 'failed').changed).toBe(false);
  });
});
