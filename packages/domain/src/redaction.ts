/**
 * Blur and redaction (VIS-009, PRD v1.1 C.5.3 and C.10). A blur region is part of a markup
 * revision: a rectangle in fractions of the upright image. What customers see is a separate
 * derivative with every region destroyed, never the original's pixels, and the original itself is
 * never changed.
 */

/** A rectangle in fractions (0–1) of the upright image's width and height. */
export interface RedactionRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Regions thinner than this fraction of a side are slips of the pointer, not regions. */
export const MIN_REDACTION_SIZE = 0.005;

/**
 * Cells across a region's longer side once its pixels are averaged down. Six cells leave the
 * shape of a face or a number plate unreadable, and nothing under a region can be recovered from
 * the derivative, because the averaged-away pixels are not in it.
 */
export const REDACTION_CELLS = 6;

/**
 * Whole pixels added around each region of the resized image: more than the reach of the
 * resampling kernel, so no pixel outside a box carries anything from inside the area.
 */
export const REDACTION_MARGIN_PX = 4;

const round = (v: number) => Math.round(v * 1e4) / 1e4;
const unit = (v: number) => Math.min(1, Math.max(0, v));

/**
 * The blur regions among a revision's shapes, clipped to the image, rounded like every stored
 * coordinate, and without slivers. Any other shape is ignored.
 */
export function redactionRegions(
  objects: readonly { type: string }[] | null | undefined,
): RedactionRegion[] {
  const regions: RedactionRegion[] = [];
  for (const o of objects ?? []) {
    if (o.type !== 'blur') continue;
    const r = o as { type: string } & RedactionRegion;
    const left = round(unit(r.x));
    const top = round(unit(r.y));
    const right = round(unit(r.x + r.width));
    const bottom = round(unit(r.y + r.height));
    if (right - left < MIN_REDACTION_SIZE || bottom - top < MIN_REDACTION_SIZE) continue;
    regions.push({ x: left, y: top, width: round(right - left), height: round(bottom - top) });
  }
  return regions;
}

/** Rounding slack when comparing stored coordinates. */
const EPSILON = 1e-4;

const contains = (outer: RedactionRegion, inner: RedactionRegion) =>
  outer.x <= inner.x + EPSILON &&
  outer.y <= inner.y + EPSILON &&
  outer.x + outer.width >= inner.x + inner.width - EPSILON &&
  outer.y + outer.height >= inner.y + inner.height - EPSILON;

/**
 * Whether going from `before` to `after` would show customers something they could not see: a
 * region that no region of `after` still covers. Adding or enlarging regions only hides more, so
 * anyone who may mark up a photo may do it; removing, moving or shrinking one is an export
 * decision (C.9).
 */
export function uncoversRedaction(before: RedactionRegion[], after: RedactionRegion[]) {
  return before.some((b) => !after.some((a) => contains(a, b)));
}

/** A region in whole pixels of an image, as the derivative obscures it. */
export interface RedactionBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * A region in whole pixels of a `width`×`height` image, grown outward to whole pixels plus
 * `REDACTION_MARGIN_PX` and clipped to the image. Null when nothing of it is inside the image.
 */
export function redactionBox(
  region: RedactionRegion,
  width: number,
  height: number,
): RedactionBox | null {
  // The slack keeps floating-point noise (0.2 + 0.4 = 0.6000000000000001) from adding a pixel;
  // the margin dwarfs it.
  const floor = (v: number) => Math.floor(v + 1e-6);
  const ceil = (v: number) => Math.ceil(v - 1e-6);
  const left = Math.max(0, floor(region.x * width) - REDACTION_MARGIN_PX);
  const top = Math.max(0, floor(region.y * height) - REDACTION_MARGIN_PX);
  const right = Math.min(width, ceil((region.x + region.width) * width) + REDACTION_MARGIN_PX);
  const bottom = Math.min(height, ceil((region.y + region.height) * height) + REDACTION_MARGIN_PX);
  if (right <= left || bottom <= top) return null;
  return { left, top, width: right - left, height: bottom - top };
}

/** The grid a box is averaged down to: `REDACTION_CELLS` across its longer side, at least 1. */
export function redactionCells(box: { width: number; height: number }) {
  const scale = Math.min(1, REDACTION_CELLS / Math.max(box.width, box.height));
  return {
    width: Math.max(1, Math.round(box.width * scale)),
    height: Math.max(1, Math.round(box.height * scale)),
  };
}
