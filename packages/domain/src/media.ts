/**
 * Visual documentation media (PRD v1.1 Appendix C.5, C.10). Originals are immutable; anything
 * shown to people is a derivative. Types are decided from the file's own bytes, never from its
 * name or the browser's declared type.
 */

export const MEDIA_KINDS = ['photo', 'video', 'document'] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

/** Evidence categories (C.5). Optional on every asset. */
export const MEDIA_CATEGORIES = [
  'before',
  'during',
  'after',
  'issue',
  'completed_work',
  'serial_label',
  'safety',
  'other',
] as const;
export type MediaCategory = (typeof MEDIA_CATEGORIES)[number];

/**
 * uploading: session issued, bytes not confirmed · processing: confirmed, worker verifying the
 * checksum and making derivatives · ready · failed (reason kept).
 */
export const MEDIA_STATUSES = ['uploading', 'processing', 'ready', 'failed'] as const;
export type MediaStatus = (typeof MEDIA_STATUSES)[number];

export const MEDIA_LOCATION_SOURCES = ['device', 'exif', 'manual'] as const;
export type MediaLocationSource = (typeof MEDIA_LOCATION_SOURCES)[number];

export const MEDIA_CONTENT_TYPES = {
  'image/jpeg': 'photo',
  'image/png': 'photo',
  'image/webp': 'photo',
  'image/heic': 'photo',
  'video/mp4': 'video',
  'video/quicktime': 'video',
  'video/webm': 'video',
  'application/pdf': 'document',
} as const satisfies Record<string, MediaKind>;
export type MediaContentType = keyof typeof MEDIA_CONTENT_TYPES;

export function isMediaContentType(value: string): value is MediaContentType {
  return Object.prototype.hasOwnProperty.call(MEDIA_CONTENT_TYPES, value);
}

/** Size limits per kind in bytes. Video default follows plan C-15 (250 MB). */
export const MEDIA_MAX_BYTES: Record<MediaKind, number> = {
  photo: 40 * 1024 * 1024,
  video: 250 * 1024 * 1024,
  document: 25 * 1024 * 1024,
};

/** Bytes needed by `sniffMediaType`. */
export const MEDIA_SNIFF_BYTES = 32;

const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'heim', 'heis', 'mif1', 'msf1']);
const QUICKTIME_BRANDS = new Set(['qt  ']);

/**
 * Identifies a supported media file from its leading bytes. Returns null for anything else, so a
 * renamed executable or HTML file cannot be stored as a photo.
 */
export function sniffMediaType(bytes: Uint8Array): MediaContentType | null {
  const starts = (sig: number[], offset = 0) => sig.every((b, i) => bytes[offset + i] === b);
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
  if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf';
  if (starts([0x1a, 0x45, 0xdf, 0xa3])) return 'video/webm';
  // ISO base media: size(4) 'ftyp' brand(4)
  if (bytes.length >= 12 && ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12);
    if (HEIC_BRANDS.has(brand)) return 'image/heic';
    if (QUICKTIME_BRANDS.has(brand)) return 'video/quicktime';
    return 'video/mp4';
  }
  return null;
}

/** Validates a declared upload before any URL is signed. Returns a problem code or null. */
export function checkMediaUpload(
  contentType: string,
  sizeBytes: number,
): 'unsupported_type' | 'too_large' | 'empty' | null {
  if (!isMediaContentType(contentType)) return 'unsupported_type';
  if (sizeBytes <= 0) return 'empty';
  if (sizeBytes > MEDIA_MAX_BYTES[MEDIA_CONTENT_TYPES[contentType]]) return 'too_large';
  return null;
}

/**
 * Two declared types can name the same bytes: browsers report HEIC and QuickTime inconsistently.
 * The sniffed type must belong to the same kind as the declared one.
 */
export function sniffMatchesDeclared(declared: MediaContentType, sniffed: MediaContentType) {
  if (declared === sniffed) return true;
  const pair = new Set([declared, sniffed]);
  return pair.has('video/mp4') && pair.has('video/quicktime');
}

/**
 * Object keys are fixed by ids, so a client can never choose or traverse a path. They do not
 * include the project: moving an asset to another project must not touch the original.
 */
export const mediaObjectKey = (
  organizationId: string,
  assetId: string,
  name: 'original' | 'thumbnail.webp' | 'preview.webp' | `redacted-r${number}.webp`,
) => `organizations/${organizationId}/media/${assetId}/${name}`;
