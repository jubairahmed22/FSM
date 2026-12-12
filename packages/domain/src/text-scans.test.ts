import { describe, expect, it } from 'vitest';
import { normalizeScanText, textScanCandidates } from './text-scans.js';

describe('textScanCandidates', () => {
  it('finds model and serial numbers under common labels', () => {
    expect(textScanCandidates('MODEL: XR-2000\nS/N: AB12345678')).toEqual([
      { field: 'model', value: 'XR-2000' },
      { field: 'serialNumber', value: 'AB12345678' },
    ]);
    expect(textScanCandidates('Model No.: 4TTR3036 Serial No: 2131XK7F')).toEqual([
      { field: 'serialNumber', value: '2131XK7F' },
      { field: 'model', value: '4TTR3036' },
    ]);
    expect(textScanCandidates('M/N GX-45/B  SER# 99-0012')).toEqual([
      { field: 'serialNumber', value: '99-0012' },
      { field: 'model', value: 'GX-45/B' },
    ]);
  });

  it('skips values without a digit, words that only start with a label, and repeats', () => {
    expect(textScanCandidates('Model Year: Twenty\nSerialized parts inside')).toEqual([]);
    expect(textScanCandidates('MODEL 12A\nmodel 12a')).toEqual([{ field: 'model', value: '12A' }]);
  });

  it('skips values longer than an equipment field', () => {
    expect(textScanCandidates(`S/N ${'9'.repeat(101)}`)).toEqual([]);
  });
});

describe('normalizeScanText', () => {
  it('trims lines, collapses blank runs and caps the length', () => {
    expect(normalizeScanText('  a   b \r\n\n\n\n c ')).toBe('a b\n\nc');
    expect(normalizeScanText('x'.repeat(6000))).toHaveLength(5000);
  });
});
