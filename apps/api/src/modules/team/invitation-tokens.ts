import { createHash, randomBytes } from 'node:crypto';

/** Invitation links stay valid for 7 days (ORG-003). */
export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** 32 random bytes as base64url (43 characters). Only the hash is stored. */
export function newInvitationToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashInvitationToken(token) };
}

export function hashInvitationToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * The token travels in the URL fragment, which browsers never send to servers or in Referer
 * headers, so it does not land in access logs or analytics.
 */
export function invitationUrl(publicUrl: string, token: string) {
  return `${publicUrl.replace(/\/$/, '')}/invite#${token}`;
}
