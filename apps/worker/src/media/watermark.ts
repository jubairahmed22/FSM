import sharp from 'sharp';
import { watermarkPlacement, type WatermarkProfile } from '@fsm/domain';

/**
 * VIS-010: draws the logo onto an already decoded export image (a report photo), returning a
 * new JPEG. Neither input is modified. Mirrors the API's watermarked download so a photo looks
 * the same in a report PDF and in a downloaded copy.
 */
export async function drawWatermark(
  image: Buffer,
  logo: Buffer,
  profile: WatermarkProfile,
): Promise<{ data: Buffer; width: number; height: number }> {
  const meta = await sharp(image).metadata();
  const logoMeta = await sharp(logo).metadata();
  const place = watermarkPlacement(
    { width: meta.width ?? 1, height: meta.height ?? 1 },
    { width: logoMeta.width ?? 1, height: logoMeta.height ?? 1 },
    profile,
  );
  const alpha = Math.round((255 * profile.opacityPercent) / 100);
  const mark = await sharp(logo)
    .resize({ width: place.width, height: place.height, fit: 'fill' })
    .ensureAlpha()
    .composite([
      {
        input: Buffer.from([255, 255, 255, alpha]),
        raw: { width: 1, height: 1, channels: 4 },
        tile: true,
        blend: 'dest-in',
      },
    ])
    .png()
    .toBuffer();
  const { data, info } = await sharp(image)
    .composite([{ input: mark, left: place.left, top: place.top }])
    .jpeg({ quality: 82 })
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}
