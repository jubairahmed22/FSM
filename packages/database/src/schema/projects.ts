import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { id, organizationId, timestamps } from './columns.js';
import { users } from './identity.js';
import { customers, serviceLocations } from './crm.js';
import { jobs, jobVisits } from './jobs.js';
import { memberships, organizations } from './tenancy.js';

export const PROJECT_STATUSES = ['active', 'completed'] as const;
export const MEDIA_KINDS = ['photo', 'video', 'document'] as const;
export const MEDIA_STATUSES = ['uploading', 'processing', 'ready', 'failed'] as const;
export const MEDIA_CATEGORIES = [
  'before',
  'during',
  'after',
  'issue',
  'completed_work',
  'serial_label',
  'safety',
  'other',
] as const;
export const MEDIA_LOCATION_SOURCES = ['device', 'exif', 'manual'] as const;
export const MEDIA_VARIANT_PURPOSES = ['thumbnail', 'preview'] as const;

/**
 * Work Projects (PRD v1.1 Appendix C.1, C.7): the durable documentation space for a job or site.
 * A job has exactly one primary project (unique job_id), created with the job; a project may
 * also stand alone for inspections, warranty or site records. Projects are archived, never
 * deleted.
 */
export const workProjects = pgTable(
  'work_projects',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    name: text().notNull(),
    description: text().notNull().default(''),
    customerId: uuid().notNull(),
    serviceLocationId: uuid(),
    jobId: uuid(),
    status: text({ enum: PROJECT_STATUSES }).notNull().default('active'),
    timezone: text().notNull(),
    createdByUserId: uuid().references(() => users.id),
    archivedAt: timestamp({ withTimezone: true }),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('work_projects_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'work_projects_customer_fk',
      columns: [t.organizationId, t.customerId],
      foreignColumns: [customers.organizationId, customers.id],
    }),
    foreignKey({
      name: 'work_projects_location_fk',
      columns: [t.organizationId, t.serviceLocationId],
      foreignColumns: [serviceLocations.organizationId, serviceLocations.id],
    }),
    foreignKey({
      name: 'work_projects_job_fk',
      columns: [t.organizationId, t.jobId],
      foreignColumns: [jobs.organizationId, jobs.id],
    }),
    uniqueIndex('work_projects_org_job_unique')
      .on(t.organizationId, t.jobId)
      .where(sql`${t.jobId} is not null`),
    index('work_projects_org_customer_idx').on(t.organizationId, t.customerId),
    index('work_projects_org_archived_idx').on(t.organizationId, t.archivedAt, t.id),
    check('work_projects_status_check', sql`${t.status} in ('active', 'completed')`),
    check('work_projects_name_check', sql`length(${t.name}) between 1 and 200`),
  ],
);

/**
 * Media assets (C.7, C.10). The original object (key, checksum, type, size) is immutable once
 * the upload is confirmed; a trigger enforces this. Device-reported values (captured_at,
 * location, device) are kept apart from server-observed ones (uploaded_at, sniffed type, size).
 */
export const mediaAssets = pgTable(
  'media_assets',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    projectId: uuid().notNull(),
    jobId: uuid(),
    visitId: uuid(),
    kind: text({ enum: MEDIA_KINDS }).notNull(),
    status: text({ enum: MEDIA_STATUSES }).notNull().default('uploading'),
    failureReason: text(),
    category: text({ enum: MEDIA_CATEGORIES }),
    caption: text().notNull().default(''),
    originalFilename: text().notNull(),
    objectKey: text().notNull(),
    contentType: text().notNull(),
    sizeBytes: bigint({ mode: 'number' }).notNull(),
    /** SHA-256 the client declared; the worker verifies the stored bytes against it. */
    checksumSha256: text().notNull(),
    width: integer(),
    height: integer(),
    // Device-reported metadata.
    capturedAt: timestamp({ withTimezone: true }),
    capturedTzOffsetMinutes: integer(),
    latitude: numeric({ precision: 9, scale: 6 }),
    longitude: numeric({ precision: 9, scale: 6 }),
    locationAccuracyM: numeric({ precision: 9, scale: 2 }),
    locationSource: text({ enum: MEDIA_LOCATION_SOURCES }),
    device: text(),
    // Server-observed metadata.
    uploadedByUserId: uuid().notNull(),
    uploadExpiresAt: timestamp({ withTimezone: true }),
    uploadedAt: timestamp({ withTimezone: true }),
    processedAt: timestamp({ withTimezone: true }),
    archivedAt: timestamp({ withTimezone: true }),
    archivedByUserId: uuid().references(() => users.id),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('media_assets_org_id_unique').on(t.organizationId, t.id),
    unique('media_assets_object_key_unique').on(t.objectKey),
    foreignKey({
      name: 'media_assets_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [workProjects.organizationId, workProjects.id],
    }),
    foreignKey({
      name: 'media_assets_job_fk',
      columns: [t.organizationId, t.jobId],
      foreignColumns: [jobs.organizationId, jobs.id],
    }),
    foreignKey({
      name: 'media_assets_visit_fk',
      columns: [t.organizationId, t.visitId],
      foreignColumns: [jobVisits.organizationId, jobVisits.id],
    }),
    foreignKey({
      name: 'media_assets_uploader_fk',
      columns: [t.organizationId, t.uploadedByUserId],
      foreignColumns: [memberships.organizationId, memberships.userId],
    }),
    index('media_assets_org_project_idx').on(t.organizationId, t.projectId, t.id),
    index('media_assets_org_job_idx').on(t.organizationId, t.jobId),
    index('media_assets_upload_expiry_idx')
      .on(t.uploadExpiresAt)
      .where(sql`${t.status} = 'uploading'`),
    check('media_assets_kind_check', sql`${t.kind} in ('photo', 'video', 'document')`),
    check(
      'media_assets_status_check',
      sql`${t.status} in ('uploading', 'processing', 'ready', 'failed')`,
    ),
    check(
      'media_assets_category_check',
      sql`${t.category} is null or ${t.category} in ('before', 'during', 'after', 'issue', 'completed_work', 'serial_label', 'safety', 'other')`,
    ),
    check(
      'media_assets_location_check',
      sql`(${t.latitude} is null) = (${t.longitude} is null)
        and (${t.latitude} is null or (${t.latitude} between -90 and 90 and ${t.longitude} between -180 and 180))
        and (${t.latitude} is null or ${t.locationSource} is not null)`,
    ),
    check(
      'media_assets_location_source_check',
      sql`${t.locationSource} is null or ${t.locationSource} in ('device', 'exif', 'manual')`,
    ),
    check('media_assets_checksum_check', sql`${t.checksumSha256} ~ '^[0-9a-f]{64}$'`),
    check('media_assets_size_check', sql`${t.sizeBytes} > 0`),
    check(
      'media_assets_key_check',
      sql`${t.objectKey} = 'organizations/' || ${t.organizationId}::text || '/media/' || ${t.id}::text || '/original'`,
    ),
    check('media_assets_caption_check', sql`length(${t.caption}) <= 2000`),
    check(
      'media_assets_failed_check',
      sql`(${t.status} = 'failed') = (${t.failureReason} is not null)`,
    ),
  ],
);

/**
 * Derivatives (C.10): thumbnails and previews made by the worker, with the settings used so
 * provenance back to the original is kept. Metadata such as GPS is never copied into them.
 */
export const mediaVariants = pgTable(
  'media_variants',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    assetId: uuid().notNull(),
    purpose: text({ enum: MEDIA_VARIANT_PURPOSES }).notNull(),
    objectKey: text().notNull(),
    contentType: text().notNull(),
    width: integer().notNull(),
    height: integer().notNull(),
    sizeBytes: bigint({ mode: 'number' }).notNull(),
    settings: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    ...timestamps(),
  },
  (t) => [
    foreignKey({
      name: 'media_variants_asset_fk',
      columns: [t.organizationId, t.assetId],
      foreignColumns: [mediaAssets.organizationId, mediaAssets.id],
    }),
    unique('media_variants_asset_purpose_unique').on(t.organizationId, t.assetId, t.purpose),
    check('media_variants_purpose_check', sql`${t.purpose} in ('thumbnail', 'preview')`),
    check(
      'media_variants_key_check',
      sql`${t.objectKey} like 'organizations/' || ${t.organizationId}::text || '/media/' || ${t.assetId}::text || '/%'`,
    ),
  ],
);

export type WorkProject = typeof workProjects.$inferSelect;
export type MediaAsset = typeof mediaAssets.$inferSelect;
export type MediaVariant = typeof mediaVariants.$inferSelect;
