import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { checkProgress, progressAmountMinor, progressPortions } from './progress-billing.js';
import { percentOfMinor } from './money.js';

const job = { netMinor: 100_000n, taxableMinor: 60_000n, totalMinor: 112_000n }; // 20% on 600

describe('[FIN-008] progress invoices', () => {
  it('takes a percentage of the value before tax', () => {
    expect(progressAmountMinor('30', job)).toBe(30_000n);
    expect(progressAmountMinor('12.5', job)).toBe(12_500n);
  });

  it('splits an amount in the job’s taxable proportion', () => {
    expect(progressPortions(30_000n, job)).toEqual({ taxableMinor: 18_000n, exemptMinor: 12_000n });
    expect(progressPortions(1n, { ...job, taxableMinor: 50_000n })).toEqual({
      taxableMinor: 0n,
      exemptMinor: 1n,
    });
    expect(progressPortions(500n, { ...job, netMinor: 0n })).toEqual({
      taxableMinor: 0n,
      exemptMinor: 500n,
    });
  });

  it('keeps the parts summing to the amount and tax close to the job’s (property)', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 1n, max: 10n ** 9n }),
        fc.bigInt({ min: 0n, max: 10n ** 9n }),
        fc.bigInt({ min: 0n, max: 10n ** 9n }),
        (net, taxableRaw, raw) => {
          const taxable = taxableRaw % (net + 1n);
          const amount = (raw % net) + 1n;
          const p = progressPortions(amount, {
            netMinor: net,
            taxableMinor: taxable,
            totalMinor: 0n,
          });
          expect(p.taxableMinor + p.exemptMinor).toBe(amount);
          expect(p.taxableMinor >= 0n && p.exemptMinor >= 0n).toBe(true);
          // Tax on the progress part vs the same share of the job's tax: off by at most a cent.
          const share = percentOfMinor(taxable, '20') * amount;
          const diff = percentOfMinor(p.taxableMinor, '20') * net - share;
          expect(diff < 0n ? -diff : diff).toBeLessThanOrEqual(net);
        },
      ),
    );
  });

  it('never bills more than the job value, nor eats into a pending deposit', () => {
    const base = { job, billedNetMinor: 0n, billedTotalMinor: 0n, depositMinor: 0n };
    expect(checkProgress(0n, base)).toMatchObject({ ok: false, code: 'amount_not_positive' });
    expect(checkProgress(100_000n, { ...base, billedTotalMinor: 112_000n })).toEqual({ ok: true });
    expect(
      checkProgress(60_001n, { ...base, billedNetMinor: 40_000n, billedTotalMinor: 0n }),
    ).toEqual({ ok: false, code: 'exceeds_job_value', remainingMinor: 60_000n });
    expect(
      checkProgress(50_000n, { ...base, billedTotalMinor: 100_000n, depositMinor: 20_000n }),
    ).toMatchObject({ ok: false, code: 'leaves_too_little_for_deposit' });
  });
});
