import { describe, expect, it } from 'vitest';
import { isOwnUploadKey, sniffImageType } from '../src/modules/settings/branding-rules.js';

describe('[ORG-004] logo upload rules', () => {
  it('identifies PNG, JPEG and WebP by content', () => {
    expect(
      sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])),
    ).toBe('image/png');
    expect(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffImageType(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
  });

  it('rejects SVG, HTML and empty files', () => {
    expect(sniffImageType(new TextEncoder().encode('<svg onload="alert(1)">'))).toBeNull();
    expect(sniffImageType(new TextEncoder().encode('<html>'))).toBeNull();
    expect(sniffImageType(new Uint8Array())).toBeNull();
  });

  it('accepts only this organization’s upload keys', () => {
    const org = '0193a1b2-0000-7000-8000-000000000001';
    const id = '0193a1b2-0000-7000-8000-0000000000ff';
    expect(isOwnUploadKey(org, `organizations/${org}/uploads/${id}`)).toBe(true);
    expect(isOwnUploadKey(org, `organizations/other/uploads/${id}`)).toBe(false);
    expect(isOwnUploadKey(org, `organizations/${org}/uploads/../../x`)).toBe(false);
    expect(isOwnUploadKey(org, `organizations/${org}/branding/${id}`)).toBe(false);
  });
});
