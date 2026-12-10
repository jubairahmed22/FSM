import { describe, expect, it } from 'vitest';
import {
  REPORT_REVISION_STATES,
  REPORT_REVISION_TRANSITIONS,
  reportRevisionActions,
  shareLinkState,
} from './reports.js';

describe('[VIS-021] report revision rules', () => {
  it('approves only rendered revisions waiting for review', () => {
    expect(reportRevisionActions('pending_review', 'pending')).toEqual(['revoke']);
    expect(reportRevisionActions('pending_review', 'failed')).toEqual(['revoke']);
    expect(reportRevisionActions('pending_review', 'ready')).toEqual(['approve', 'revoke']);
  });

  it('shares only the approved revision and never brings back a revoked one', () => {
    expect(reportRevisionActions('approved', 'ready')).toContain('share');
    expect(reportRevisionActions('superseded', 'ready')).toEqual(['revoke']);
    expect(reportRevisionActions('revoked', 'ready')).toEqual([]);
    for (const state of REPORT_REVISION_STATES) {
      expect(REPORT_REVISION_TRANSITIONS[state]).not.toContain('pending_review');
    }
  });
});

describe('[VIS-019] share link state', () => {
  const now = new Date('2026-06-01T12:00:00Z');
  it('is active until it expires or is revoked', () => {
    expect(shareLinkState({ revokedAt: null, expiresAt: '2026-06-02T00:00:00Z' }, now)).toBe(
      'active',
    );
    expect(shareLinkState({ revokedAt: null, expiresAt: now }, now)).toBe('expired');
    expect(
      shareLinkState({ revokedAt: '2026-05-01T00:00:00Z', expiresAt: '2027-01-01T00:00:00Z' }, now),
    ).toBe('revoked');
  });
});
