import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * Seals small credentials (webhook signing secrets, PRD §9.4 "credentials are encrypted at
 * rest") with AES-256-GCM. The sealed form is `v1.<iv>.<tag>.<ciphertext>`, base64url parts, so
 * a later key or algorithm change can add a new version prefix.
 */
export type DataKey = Buffer;

/** Development-only key; production must set DATA_ENCRYPTION_KEY from the secrets manager. */
const DEV_KEY_SEED = 'fsm-local-data-encryption-key-not-for-production';

/**
 * Decodes a base64 (or base64url) 32-byte key. Without a value, outside production, a fixed
 * development key is used.
 */
export function loadDataKey(value: string | undefined, production: boolean): DataKey {
  if (!value) {
    if (production) throw new Error('DATA_ENCRYPTION_KEY is required in production');
    return createHash('sha256').update(DEV_KEY_SEED).digest();
  }
  const key = Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  if (key.length !== 32) throw new Error('DATA_ENCRYPTION_KEY must be 32 bytes, base64-encoded');
  return key;
}

export function sealSecret(plaintext: string, key: DataKey): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv, tag, ciphertext]
    .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
    .join('.');
}

export function openSecret(sealed: string, key: DataKey): string {
  const [version, iv, tag, ciphertext] = sealed.split('.');
  if (version !== 'v1' || !iv || !tag || ciphertext === undefined) {
    throw new Error('Unrecognized sealed secret');
  }
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}
