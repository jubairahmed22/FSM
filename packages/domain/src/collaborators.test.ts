import { describe, expect, it } from 'vitest';
import { collaboratorStatus } from './collaborators.js';
import { ROLE_TEMPLATES } from './roles.js';

const now = new Date('2026-06-01T12:00:00Z');
const later = new Date('2026-06-02T12:00:00Z');
const earlier = new Date('2026-05-31T12:00:00Z');
const base = {
  revokedAt: null,
  acceptedAt: null,
  invitationExpiresAt: later,
  accessExpiresAt: null,
};

describe('collaboratorStatus (VIS-020)', () => {
  it('follows invitation, acceptance, access end and revocation', () => {
    expect(collaboratorStatus(base, now)).toBe('invited');
    expect(collaboratorStatus({ ...base, invitationExpiresAt: earlier }, now)).toBe('expired');
    // Accepted: the invitation's own expiry no longer matters.
    expect(
      collaboratorStatus({ ...base, acceptedAt: earlier, invitationExpiresAt: earlier }, now),
    ).toBe('active');
    expect(collaboratorStatus({ ...base, acceptedAt: earlier, accessExpiresAt: later }, now)).toBe(
      'active',
    );
    expect(collaboratorStatus({ ...base, acceptedAt: earlier, accessExpiresAt: now }, now)).toBe(
      'expired',
    );
    expect(collaboratorStatus({ ...base, acceptedAt: earlier, revokedAt: now }, now)).toBe(
      'revoked',
    );
  });

  it('lets owners, admins and dispatchers manage collaborators', () => {
    const holders = Object.values(ROLE_TEMPLATES)
      .filter((r) => r.permissions.includes('collaborator.manage'))
      .map((r) => r.key)
      .sort();
    expect(holders).toEqual(['admin', 'dispatcher', 'owner']);
  });
});
