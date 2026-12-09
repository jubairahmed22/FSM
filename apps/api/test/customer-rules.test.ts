import { describe, expect, it } from 'vitest';
import {
  csvCell,
  decodeCursor,
  displayNameOf,
  encodeCursor,
  likeEscape,
  phoneDigitsOf,
  toCsv,
} from '../src/modules/customers/customer-rules.js';

describe('[CRM-001][CRM-004] customer rules', () => {
  it('derives display names by customer type', () => {
    expect(displayNameOf({ customerType: 'business', companyName: 'Acme', firstName: 'Ann' })).toBe(
      'Acme',
    );
    expect(displayNameOf({ customerType: 'individual', firstName: 'Ann', lastName: 'Lee' })).toBe(
      'Ann Lee',
    );
    expect(displayNameOf({ customerType: 'individual', lastName: 'Lee' })).toBe('Lee');
  });

  it('normalizes phones to digits for duplicate checks', () => {
    expect(phoneDigitsOf('+1 (555) 010-2000')).toBe('15550102000');
    expect(phoneDigitsOf('123')).toBeNull();
    expect(phoneDigitsOf(null)).toBeNull();
  });

  it('escapes LIKE wildcards', () => {
    expect(likeEscape('50%_off\\')).toBe('50\\%\\_off\\\\');
  });

  it('quotes CSV cells and neutralises formulas', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+44 20')).toBe("'+44 20");
    expect(csvCell(null)).toBe('');
    expect(toCsv(['a', 'b'], [[1, 'x']])).toBe('a,b\r\n1,x\r\n');
  });

  it('round-trips cursors and rejects tampered ones', () => {
    const cursor = { k: 'Acme', id: '0190a0a0-0000-7000-8000-000000000001' };
    expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor);
    expect(decodeCursor('not-a-cursor')).toBeNull();
    expect(decodeCursor(Buffer.from('{"k":1,"id":"x"}').toString('base64url'))).toBeNull();
  });
});
