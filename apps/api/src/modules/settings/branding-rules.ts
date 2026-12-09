/**
 * Identifies an image by its leading bytes, so a renamed file (or script dressed up as an image)
 * is rejected whatever Content-Type the browser declared (PRD §12: validate size, type and content).
 */
export function sniffImageType(
  bytes: Uint8Array,
): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  const starts = (sig: number[], offset = 0) => sig.every((b, i) => bytes[offset + i] === b);
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg';
  // RIFF....WEBP
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  return null;
}

export const uploadPrefix = (organizationId: string) => `organizations/${organizationId}/uploads/`;

/** True if the key is one of this organization's upload keys, with no path tricks. */
export function isOwnUploadKey(organizationId: string, key: string): boolean {
  const prefix = uploadPrefix(organizationId);
  return key.startsWith(prefix) && /^[0-9a-f-]{36}$/.test(key.slice(prefix.length));
}
