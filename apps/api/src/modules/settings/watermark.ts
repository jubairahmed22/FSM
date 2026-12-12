import sharp from 'sharp';
import { eq, mediaWatermarkProfiles, organizationSettings, type Transaction } from '@fsm/database';
import { DEFAULT_WATERMARK, watermarkPlacement, type WatermarkProfile } from '@fsm/domain';

/** The organization's watermark profile, or the defaults (version 0) before it is first saved. */
export async function loadWatermarkProfile(
  tx: Transaction,
  organizationId: string,
  forUpdate = false,
): Promise<WatermarkProfile & { version: number; logoKey: string | null }> {
  const q = tx
    .select()
    .from(mediaWatermarkProfiles)
    .where(eq(mediaWatermarkProfiles.organizationId, organizationId));
  const [row] = forUpdate ? await q.for('update') : await q;
  const [settings] = await tx
    .select({ logoKey: organizationSettings.logoKey })
    .from(organizationSettings)
    .where(eq(organizationSettings.organizationId, organizationId));
  return {
    position: row?.position ?? DEFAULT_WATERMARK.position,
    scalePercent: row?.scalePercent ?? DEFAULT_WATERMARK.scalePercent,
    opacityPercent: row?.opacityPercent ?? DEFAULT_WATERMARK.opacityPercent,
    version: row?.version ?? 0,
    logoKey: settings?.logoKey ?? null,
  };
}

/**
 * VIS-010: a JPEG copy of `image` with the logo drawn on it. The inputs are never modified; the
 * logo keeps its aspect ratio and is faded to the profile's opacity.
 */
export async function watermarkedJpeg(
  image: Buffer,
  logo: Buffer,
  profile: WatermarkProfile,
  maxSide = 2400,
): Promise<{ data: Buffer; width: number; height: number }> {
  const base = await sharp(image)
    .rotate()
    .resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .toBuffer({ resolveWithObject: true });
  const logoMeta = await sharp(logo).metadata();
  const place = watermarkPlacement(
    { width: base.info.width, height: base.info.height },
    { width: logoMeta.width ?? 1, height: logoMeta.height ?? 1 },
    profile,
  );
  const alpha = Math.round((255 * profile.opacityPercent) / 100);
  const mark = await sharp(logo)
    .resize({ width: place.width, height: place.height, fit: 'fill' })
    .ensureAlpha()
    // Scale the logo's own transparency by the opacity: `dest-in` keeps its pixels where the
    // uniform overlay is, multiplying their alpha by the overlay's.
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
  const { data, info } = await sharp(base.data)
    .composite([{ input: mark, left: place.left, top: place.top }])
    .jpeg({ quality: 85 })
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}
