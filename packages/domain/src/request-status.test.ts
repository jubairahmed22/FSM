import { describe, expect, it } from 'vitest';
import { checkRequestTransition, REQUEST_STATUSES, type RequestStatus } from './request-status.js';

describe('[REQ-002] request lifecycle (PRD 7.1, C-5)', () => {
  const allowed: [RequestStatus, RequestStatus][] = [
    ['new', 'contacted'],
    ['new', 'qualified'],
    ['new', 'declined'],
    ['new', 'closed'],
    ['contacted', 'qualified'],
    ['contacted', 'declined'],
    ['contacted', 'closed'],
    ['qualified', 'declined'],
    ['qualified', 'closed'],
    ['quoted', 'declined'],
    ['quoted', 'closed'],
    ['declined', 'new'],
    ['closed', 'new'],
  ];

  it('allows exactly the listed manual transitions', () => {
    for (const from of REQUEST_STATUSES) {
      for (const to of REQUEST_STATUSES) {
        const expected = allowed.some(([f, t]) => f === from && t === to);
        expect(checkRequestTransition(from, to).ok, `${from} → ${to}`).toBe(expected);
      }
    }
  });

  it('reserves quoted and converted for conversions', () => {
    expect(checkRequestTransition('qualified', 'quoted')).toEqual({
      ok: false,
      reason: 'conversion_only',
    });
    expect(checkRequestTransition('new', 'converted')).toEqual({
      ok: false,
      reason: 'conversion_only',
    });
  });

  it('treats converted as terminal and flags reopening', () => {
    expect(checkRequestTransition('converted', 'new')).toEqual({ ok: false, reason: 'terminal' });
    expect(checkRequestTransition('declined', 'new')).toEqual({ ok: true, reopen: true });
    expect(checkRequestTransition('new', 'closed')).toEqual({ ok: true, reopen: false });
  });
});
