import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * CRM-005: the link in a customer's service emails that lets them turn those emails off or back
 * on without signing in. The token carries the organization and customer ids and a MAC over them
 * under the server secret, so it needs no table and cannot be forged or pointed at another
 * customer. It does not expire: an unsubscribe link has to keep working.
 */
const MAC_BYTES = 16;

function uuidBytes(uuid: string): Buffer {
  return Buffer.from(uuid.replace(/-/g, ''), 'hex');
}

function uuidOf(bytes: Buffer): string {
  const h = bytes.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function mac(secret: string, ids: Buffer): Buffer {
  return createHmac('sha256', secret)
    .update('email-preferences:v1:')
    .update(ids)
    .digest()
    .subarray(0, MAC_BYTES);
}

export function emailPreferencesToken(
  secret: string,
  organizationId: string,
  customerId: string,
): string {
  const ids = Buffer.concat([uuidBytes(organizationId), uuidBytes(customerId)]);
  return Buffer.concat([ids, mac(secret, ids)]).toString('base64url');
}

export function readEmailPreferencesToken(
  secret: string,
  token: string,
): { organizationId: string; customerId: string } | null {
  if (!/^[A-Za-z0-9_-]+$/.test(token)) return null;
  const raw = Buffer.from(token, 'base64url');
  if (raw.length !== 32 + MAC_BYTES) return null;
  const ids = raw.subarray(0, 32);
  if (!timingSafeEqual(raw.subarray(32), mac(secret, ids))) return null;
  return { organizationId: uuidOf(ids.subarray(0, 16)), customerId: uuidOf(ids.subarray(16)) };
}

/** The customer-facing page; the token stays in the fragment so it never reaches server logs. */
export function emailPreferencesUrl(
  publicUrl: string,
  secret: string,
  organizationId: string,
  customerId: string,
): string {
  const base = publicUrl.replace(/\/$/, '');
  return `${base}/portal/email-preferences#${emailPreferencesToken(secret, organizationId, customerId)}`;
}
