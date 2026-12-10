import { describe, expect, it } from 'vitest';
import { checkMediaUpload, mediaObjectKey, sniffMediaType, sniffMatchesDeclared } from './media.js';

const bytes = (...parts: (number[] | string)[]) =>
  Uint8Array.from(
    parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)),
  );

describe('[VIS-005] media type sniffing', () => {
  it('recognizes supported images, videos and PDFs by their bytes', () => {
    expect(sniffMediaType(bytes([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffMediaType(bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0a]))).toBe('image/png');
    expect(sniffMediaType(bytes('RIFF', [0, 0, 0, 0], 'WEBP'))).toBe('image/webp');
    expect(sniffMediaType(bytes('%PDF-1.7'))).toBe('application/pdf');
    expect(sniffMediaType(bytes([0x1a, 0x45, 0xdf, 0xa3]))).toBe('video/webm');
    expect(sniffMediaType(bytes([0, 0, 0, 0x18], 'ftypisom'))).toBe('video/mp4');
    expect(sniffMediaType(bytes([0, 0, 0, 0x14], 'ftypqt  '))).toBe('video/quicktime');
    expect(sniffMediaType(bytes([0, 0, 0, 0x18], 'ftypheic'))).toBe('image/heic');
  });

  it('rejects anything else, whatever it is called', () => {
    expect(sniffMediaType(bytes('<html><script>'))).toBeNull();
    expect(sniffMediaType(bytes('MZ'))).toBeNull();
    expect(sniffMediaType(new Uint8Array())).toBeNull();
  });

  it('accepts MP4/QuickTime confusion but not a change of kind', () => {
    expect(sniffMatchesDeclared('video/quicktime', 'video/mp4')).toBe(true);
    expect(sniffMatchesDeclared('image/jpeg', 'image/png')).toBe(false);
    expect(sniffMatchesDeclared('image/jpeg', 'application/pdf')).toBe(false);
  });
});

describe('[VIS-002] upload limits', () => {
  it('checks the declared type and size before signing', () => {
    expect(checkMediaUpload('image/jpeg', 1000)).toBeNull();
    expect(checkMediaUpload('text/html', 1000)).toBe('unsupported_type');
    expect(checkMediaUpload('image/jpeg', 0)).toBe('empty');
    expect(checkMediaUpload('image/jpeg', 41 * 1024 * 1024)).toBe('too_large');
    expect(checkMediaUpload('video/mp4', 200 * 1024 * 1024)).toBeNull();
    expect(checkMediaUpload('video/mp4', 251 * 1024 * 1024)).toBe('too_large');
  });

  it('derives object keys from ids only', () => {
    expect(mediaObjectKey('o', 'a', 'original')).toBe('organizations/o/media/a/original');
  });
});
