import { describe, expect, it } from 'vitest';
import { checkFieldAction, checkOccurredAt, fieldActions } from './field.js';

describe('[TEC-003][TEC-004] field actions', () => {
  it('moves a visit through travel, arrival, work and completion', () => {
    expect(fieldActions('scheduled')).toEqual(['en_route', 'arrive']);
    expect(checkFieldAction('scheduled', 'en_route')).toEqual({
      ok: true,
      to: 'en_route',
      stopOpenEntry: true,
      startEntry: 'travel',
    });
    expect(checkFieldAction('en_route', 'arrive')).toMatchObject({
      to: 'on_site',
      startEntry: 'on_site',
    });
    expect(checkFieldAction('on_site', 'start_work')).toMatchObject({
      to: 'in_progress',
      stopOpenEntry: false,
    });
    expect(checkFieldAction('in_progress', 'complete')).toMatchObject({
      to: 'completed',
      startEntry: null,
    });
  });

  it('refuses actions out of order and on closed visits', () => {
    expect(checkFieldAction('unscheduled', 'en_route')).toEqual({ ok: false });
    expect(checkFieldAction('en_route', 'complete')).toEqual({ ok: false });
    expect(checkFieldAction('completed', 'arrive')).toEqual({ ok: false });
    expect(fieldActions('cancelled')).toEqual([]);
  });

  it('accepts device times within the skew and offline windows', () => {
    const now = Date.parse('2027-03-01T12:00:00Z');
    expect(checkOccurredAt(now + 60_000, now)).toBeNull();
    expect(checkOccurredAt(now + 10 * 60_000, now)).toBe('in_future');
    expect(checkOccurredAt(now - 6 * 86_400_000, now)).toBeNull();
    expect(checkOccurredAt(now - 8 * 86_400_000, now)).toBe('too_old');
  });
});
