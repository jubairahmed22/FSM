import { describe, expect, it } from 'vitest';
import {
  REDACTION_CELLS,
  REDACTION_MARGIN_PX,
  redactionBox,
  redactionCells,
  redactionRegions,
  uncoversRedaction,
} from './redaction.js';

const blur = (x: number, y: number, width: number, height: number) => ({
  type: 'blur',
  x,
  y,
  width,
  height,
});

describe('[VIS-009] blur regions', () => {
  it('takes only blur shapes, clipped to the image and without slivers', () => {
    const regions = redactionRegions([
      { type: 'arrow' },
      blur(0.1, 0.2, 0.3, 0.4),
      blur(0.9, 0.9, 0.5, 0.5),
      blur(0.5, 0.5, 0.001, 0.4),
      { type: 'rectangle', x: 0, y: 0, width: 1, height: 1 } as { type: string },
    ]);
    expect(regions).toEqual([
      { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
      { x: 0.9, y: 0.9, width: 0.1, height: 0.1 },
    ]);
    expect(redactionRegions(null)).toEqual([]);
  });

  it('lets anyone add or grow a region but treats removing, moving or shrinking it as uncovering', () => {
    const face = { x: 0.1, y: 0.1, width: 0.2, height: 0.2 };
    const plate = { x: 0.6, y: 0.7, width: 0.2, height: 0.05 };
    expect(uncoversRedaction([], [face])).toBe(false);
    expect(uncoversRedaction([face], [face, plate])).toBe(false);
    expect(uncoversRedaction([face], [{ x: 0.05, y: 0.05, width: 0.3, height: 0.3 }])).toBe(false);
    expect(uncoversRedaction([face, plate], [face])).toBe(true);
    expect(uncoversRedaction([face], [{ ...face, x: 0.2 }])).toBe(true);
    expect(uncoversRedaction([face], [{ ...face, width: 0.1 }])).toBe(true);
    expect(uncoversRedaction([face], [])).toBe(true);
  });

  it('turns a region into whole pixels with a margin, clipped to the image', () => {
    expect(redactionBox({ x: 0.1, y: 0.2, width: 0.3, height: 0.4 }, 1000, 500)).toEqual({
      left: 100 - REDACTION_MARGIN_PX,
      top: 100 - REDACTION_MARGIN_PX,
      width: 300 + 2 * REDACTION_MARGIN_PX,
      height: 200 + 2 * REDACTION_MARGIN_PX,
    });
    // Partial pixels are covered, and nothing reaches outside the image.
    expect(redactionBox({ x: 0.0005, y: 0.9, width: 0.9995, height: 0.1 }, 1001, 101)).toEqual({
      left: 0,
      top: 90 - REDACTION_MARGIN_PX,
      width: 1001,
      height: 11 + REDACTION_MARGIN_PX,
    });
    expect(redactionBox({ x: 1, y: 1, width: 0, height: 0 }, 10, 10)).toEqual({
      left: 10 - REDACTION_MARGIN_PX,
      top: 10 - REDACTION_MARGIN_PX,
      width: REDACTION_MARGIN_PX,
      height: REDACTION_MARGIN_PX,
    });
  });

  it('averages a region down to a few cells across its longer side', () => {
    expect(redactionCells({ width: 600, height: 300 })).toEqual({
      width: REDACTION_CELLS,
      height: REDACTION_CELLS / 2,
    });
    expect(redactionCells({ width: 900, height: 20 })).toEqual({
      width: REDACTION_CELLS,
      height: 1,
    });
    expect(redactionCells({ width: 4, height: 3 })).toEqual({ width: 4, height: 3 });
  });
});
