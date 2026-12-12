/**
 * VIS-010 / C.5.3: a company logo placed on customer-facing copies of photos. The original is
 * never changed; the logo is drawn onto export derivatives (report PDFs, watermarked downloads).
 */

export const WATERMARK_POSITIONS = [
  'top_left',
  'top_right',
  'center',
  'bottom_left',
  'bottom_right',
] as const;
export type WatermarkPosition = (typeof WATERMARK_POSITIONS)[number];

export const WATERMARK_POSITION_LABELS: Record<WatermarkPosition, string> = {
  top_left: 'Top left',
  top_right: 'Top right',
  center: 'Centre',
  bottom_left: 'Bottom left',
  bottom_right: 'Bottom right',
};

/** Logo width as a percentage of the photo's width. */
export const WATERMARK_SCALE = { min: 5, max: 50, default: 20 } as const;
/** How opaque the logo is, in percent. */
export const WATERMARK_OPACITY = { min: 10, max: 100, default: 70 } as const;
/** The logo never covers more than this share of the photo's height. */
const MAX_HEIGHT_SHARE = 0.4;
/** Gap to the photo's edge as a share of its shorter side. */
const MARGIN_SHARE = 0.03;

export interface WatermarkProfile {
  position: WatermarkPosition;
  scalePercent: number;
  opacityPercent: number;
}

export const DEFAULT_WATERMARK: WatermarkProfile = {
  position: 'bottom_right',
  scalePercent: WATERMARK_SCALE.default,
  opacityPercent: WATERMARK_OPACITY.default,
};

export interface WatermarkPlacement {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Where the logo goes on a photo, in whole pixels. The logo keeps its aspect ratio, is
 * `scalePercent` of the photo's width (shrunk if it would be taller than 40% of the photo) and
 * sits a small margin in from the chosen corner. Never larger than the photo.
 */
export function watermarkPlacement(
  photo: { width: number; height: number },
  logo: { width: number; height: number },
  profile: Pick<WatermarkProfile, 'position' | 'scalePercent'>,
): WatermarkPlacement {
  const scale = Math.min(Math.max(profile.scalePercent, WATERMARK_SCALE.min), WATERMARK_SCALE.max);
  const aspect = logo.height / logo.width;
  let width = (photo.width * scale) / 100;
  let height = width * aspect;
  const maxHeight = photo.height * MAX_HEIGHT_SHARE;
  if (height > maxHeight) {
    height = maxHeight;
    width = height / aspect;
  }
  width = Math.max(1, Math.round(width));
  height = Math.max(1, Math.round(height));
  const margin = Math.round(Math.min(photo.width, photo.height) * MARGIN_SHARE);
  const right = photo.width - width - margin;
  const bottom = photo.height - height - margin;
  const [left, top] = {
    top_left: [margin, margin],
    top_right: [right, margin],
    center: [Math.round((photo.width - width) / 2), Math.round((photo.height - height) / 2)],
    bottom_left: [margin, bottom],
    bottom_right: [right, bottom],
  }[profile.position];
  return { left: Math.max(0, left!), top: Math.max(0, top!), width, height };
}
