import { sql } from 'drizzle-orm';
import { check, integer, pgTable, text, unique } from 'drizzle-orm/pg-core';
import { id, organizationId, timestamps } from './columns.js';
import { organizations } from './tenancy.js';

export const WATERMARK_POSITION_VALUES = [
  'top_left',
  'top_right',
  'center',
  'bottom_left',
  'bottom_right',
] as const;

/**
 * VIS-010 / C.5.3: how the organization's logo is drawn on customer-facing copies of photos.
 * One profile per organization; the logo itself is the branding logo (ORG-004). Originals are
 * never changed: the logo goes onto export derivatives only.
 */
export const mediaWatermarkProfiles = pgTable(
  'media_watermark_profiles',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    position: text({ enum: WATERMARK_POSITION_VALUES }).notNull().default('bottom_right'),
    scalePercent: integer().notNull().default(20),
    opacityPercent: integer().notNull().default(70),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('media_watermark_profiles_org_unique').on(t.organizationId),
    check(
      'media_watermark_profiles_position_check',
      sql`${t.position} in ('top_left', 'top_right', 'center', 'bottom_left', 'bottom_right')`,
    ),
    check('media_watermark_profiles_scale_check', sql`${t.scalePercent} between 5 and 50`),
    check('media_watermark_profiles_opacity_check', sql`${t.opacityPercent} between 10 and 100`),
  ],
);
