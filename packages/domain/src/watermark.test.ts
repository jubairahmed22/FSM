import { describe, expect, it } from 'vitest';
import { watermarkPlacement } from './watermark.js';

describe('[VIS-010] watermark placement', () => {
  const photo = { width: 2000, height: 1000 };
  const logo = { width: 400, height: 100 };

  it('scales the logo to a share of the photo width and keeps its aspect ratio', () => {
    expect(watermarkPlacement(photo, logo, { position: 'bottom_right', scalePercent: 20 })).toEqual(
      { left: 2000 - 400 - 30, top: 1000 - 100 - 30, width: 400, height: 100 },
    );
  });

  it('places the logo in each corner or the centre with the same margin', () => {
    const at = (position: Parameters<typeof watermarkPlacement>[2]['position']) =>
      watermarkPlacement(photo, logo, { position, scalePercent: 10 });
    expect(at('top_left')).toMatchObject({ left: 30, top: 30, width: 200, height: 50 });
    expect(at('top_right')).toMatchObject({ left: 1770, top: 30 });
    expect(at('bottom_left')).toMatchObject({ left: 30, top: 920 });
    expect(at('center')).toMatchObject({ left: 900, top: 475 });
  });

  it('shrinks a tall logo so it covers at most 40% of the photo height', () => {
    const p = watermarkPlacement(
      { width: 1000, height: 500 },
      { width: 100, height: 200 },
      { position: 'top_left', scalePercent: 50 },
    );
    expect(p).toMatchObject({ width: 100, height: 200 });
  });

  it('clamps out-of-range scales and never returns a zero-sized or off-photo logo', () => {
    expect(watermarkPlacement(photo, logo, { position: 'top_left', scalePercent: 500 }).width).toBe(
      1000,
    );
    const tiny = watermarkPlacement(
      { width: 10, height: 10 },
      { width: 1000, height: 1 },
      { position: 'bottom_right', scalePercent: 5 },
    );
    expect(tiny.width).toBeGreaterThanOrEqual(1);
    expect(tiny.height).toBeGreaterThanOrEqual(1);
    expect(tiny.left).toBeGreaterThanOrEqual(0);
    expect(tiny.top).toBeGreaterThanOrEqual(0);
  });
});
