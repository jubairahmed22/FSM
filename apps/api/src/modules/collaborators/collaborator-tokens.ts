import { createHash, randomBytes } from 'node:crypto';

/** 32 random bytes as base64url. Only the SHA-256 is stored. */
export function newCollaboratorToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashCollaboratorToken(token) };
}

export const hashCollaboratorToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

/** The token travels in the URL fragment, so it never reaches server or proxy logs. */
export const collaboratorInviteUrl = (publicUrl: string, token: string) =>
  `${publicUrl.replace(/\/$/, '')}/collaborate/accept#${token}`;
