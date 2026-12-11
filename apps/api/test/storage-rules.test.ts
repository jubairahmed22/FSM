import { describe, expect, it } from 'vitest';
import { attachmentDisposition } from '../src/storage/storage.js';

describe('[VIS-034] download file names', () => {
  it('keeps plain names as they are', () => {
    expect(attachmentDisposition('IMG_0042.jpg')).toBe(
      `attachment; filename="IMG_0042.jpg"; filename*=UTF-8''IMG_0042.jpg`,
    );
  });

  it('cannot be broken by quotes or semicolons, and keeps the exact name in UTF-8', () => {
    expect(attachmentDisposition('Ünïcode "roof";(1).jpg')).toBe(
      `attachment; filename="Unicode roof(1).jpg"; filename*=UTF-8''%C3%9Cn%C3%AFcode%20%22roof%22%3B%281%29.jpg`,
    );
  });

  it('falls back to a generic name when nothing printable is left', () => {
    expect(attachmentDisposition('写真.png')).toBe(
      `attachment; filename=".png"; filename*=UTF-8''%E5%86%99%E7%9C%9F.png`,
    );
    expect(attachmentDisposition('\u0000\u001f')).toBe(
      `attachment; filename="download"; filename*=UTF-8''%00%1F`,
    );
  });
});
