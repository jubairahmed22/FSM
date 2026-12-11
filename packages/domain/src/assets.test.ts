import { describe, expect, it } from 'vitest';
import { warrantyState } from './assets.js';

describe('[JOB-008] warrantyState', () => {
  it('reads unknown, active, expiring and expired', () => {
    expect(warrantyState(null, '2026-06-01')).toBe('unknown');
    expect(warrantyState('2027-06-01', '2026-06-01')).toBe('active');
    expect(warrantyState('2026-07-01', '2026-06-01')).toBe('expiring');
    expect(warrantyState('2026-06-01', '2026-06-01')).toBe('expiring');
    expect(warrantyState('2026-05-31', '2026-06-01')).toBe('expired');
  });
});
