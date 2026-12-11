import { describe, expect, it } from 'vitest';
import { depositMinor, depositRuleProblem } from './deposits.js';

describe('[QUO-007] deposits', () => {
  it('takes a share of the accepted total, rounded half-even', () => {
    expect(depositMinor({ type: 'percent', percent: '25' }, 15400n, 2)).toBe(3850n);
    // 33.33% of 100.01 = 33.333333 → 33.33
    expect(depositMinor({ type: 'percent', percent: '33.33' }, 10001n, 2)).toBe(3333n);
    // Half-even: 50% of 0.05 = 0.025 → 0.02
    expect(depositMinor({ type: 'percent', percent: '50' }, 5n, 2)).toBe(2n);
  });

  it('a fixed deposit never exceeds the total, and none means none', () => {
    expect(depositMinor({ type: 'fixed', amount: '100' }, 54000n, 2)).toBe(10000n);
    expect(depositMinor({ type: 'fixed', amount: '1000' }, 54000n, 2)).toBe(54000n);
    expect(depositMinor({ type: 'fixed', amount: '500' }, 1200n, 0)).toBe(500n);
    expect(depositMinor({ type: 'none' }, 54000n, 2)).toBeNull();
  });

  it('rejects percentages outside (0, 100] and amounts that are not positive money', () => {
    expect(depositRuleProblem({ type: 'percent', percent: '0' }, 2)).toBe('invalid_percent');
    expect(depositRuleProblem({ type: 'percent', percent: '100.5' }, 2)).toBe('invalid_percent');
    expect(depositRuleProblem({ type: 'percent', percent: '12.345' }, 2)).toBe('invalid_percent');
    expect(depositRuleProblem({ type: 'percent', percent: 'ten' }, 2)).toBe('invalid_percent');
    expect(depositRuleProblem({ type: 'percent', percent: '100' }, 2)).toBeNull();
    expect(depositRuleProblem({ type: 'fixed', amount: '0' }, 2)).toBe('invalid_amount');
    expect(depositRuleProblem({ type: 'fixed', amount: '10.005' }, 2)).toBe('invalid_amount');
    expect(depositRuleProblem({ type: 'fixed', amount: '10.5' }, 0)).toBe('invalid_amount');
    expect(depositRuleProblem({ type: 'fixed', amount: '250.00' }, 2)).toBeNull();
    expect(depositRuleProblem({ type: 'none' }, 2)).toBeNull();
  });
});
