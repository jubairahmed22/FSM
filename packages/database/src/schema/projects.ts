import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { citext, id, organizationId, timestamps } from './columns.js';
import { users } from './identity.js';
import { customers, serviceLocations } from './crm.js';
import { jobs, jobVisits } from './jobs.js';
import { memberships, organizations } from './tenancy.js';
import { projectCollaborators } from './collaborators.js';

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
    uploadedByUserId: uuid()
      .notNull()
      .references(() => users.id),
    /** Set when an external collaborator added the photo (VIS-020); they are not members. */
    uploadedByCollaboratorId: uuid(),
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
      name: 'media_assets_collaborator_fk',
      columns: [t.organizationId, t.uploadedByCollaboratorId],
      foreignColumns: [projectCollaborators.organizationId, projectCollaborators.id],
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

/** Media tags (VIS-012): an organization-wide vocabulary, matched case-insensitively. */
export const mediaTags = pgTable(
  'media_tags',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    name: citext().notNull(),
    createdByUserId: uuid().references(() => users.id),
    ...timestamps(),
  },
  (t) => [
    unique('media_tags_org_id_unique').on(t.organizationId, t.id),
    unique('media_tags_org_name_unique').on(t.organizationId, t.name),
    check('media_tags_name_check', sql`length(${t.name}) between 1 and 50`),
  ],
);

/** Tags applied to media. Removing a tag deletes the row; the audit log keeps the history. */
export const mediaAssetTags = pgTable(
  'media_asset_tags',
  {
    organizationId: organizationId().references(() => organizations.id),
    assetId: uuid().notNull(),
    tagId: uuid().notNull(),
    createdByUserId: uuid().references(() => users.id),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.assetId, t.tagId] }),
    foreignKey({
      name: 'media_asset_tags_asset_fk',
      columns: [t.organizationId, t.assetId],
      foreignColumns: [mediaAssets.organizationId, mediaAssets.id],
    }),
    foreignKey({
      name: 'media_asset_tags_tag_fk',
      columns: [t.organizationId, t.tagId],
      foreignColumns: [mediaTags.organizationId, mediaTags.id],
    }),
    index('media_asset_tags_tag_idx').on(t.organizationId, t.tagId),
  ],
);

/** Project labels (VIS-012): classify projects, e.g. "Warranty", "Insurance claim". */
export const projectLabels = pgTable(
  'project_labels',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    name: citext().notNull(),
    ...timestamps(),
  },
  (t) => [
    unique('project_labels_org_id_unique').on(t.organizationId, t.id),
    unique('project_labels_org_name_unique').on(t.organizationId, t.name),
    check('project_labels_name_check', sql`length(${t.name}) between 1 and 50`),
  ],
);

export const workProjectLabels = pgTable(
  'work_project_labels',
  {
    organizationId: organizationId().references(() => organizations.id),
    projectId: uuid().notNull(),
    labelId: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.projectId, t.labelId] }),
    foreignKey({
      name: 'work_project_labels_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [workProjects.organizationId, workProjects.id],
    }),
    foreignKey({
      name: 'work_project_labels_label_fk',
      columns: [t.organizationId, t.labelId],
      foreignColumns: [projectLabels.organizationId, projectLabels.id],
    }),
    index('work_project_labels_label_idx').on(t.organizationId, t.labelId),
  ],
);

/**
 * Project and media comments (VIS-018, C.5). A comment on a photo may be anchored to a point
 * (0–1 of width and height). Comments are withdrawn, never deleted, so threads keep their
 * history; the body of a withdrawn comment is cleared.
 */
export const projectComments = pgTable(
  'project_comments',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    projectId: uuid().notNull(),
    assetId: uuid(),
    body: text().notNull(),
    anchorX: numeric({ precision: 5, scale: 4 }),
    anchorY: numeric({ precision: 5, scale: 4 }),
    authorUserId: uuid()
      .notNull()
      .references(() => users.id),
    /** Set when an external collaborator wrote the comment (VIS-020); they are not members. */
    authorCollaboratorId: uuid(),
    /** The markup revision a pinned comment was made against (C.5.3). */
    annotationRevision: integer(),
    withdrawnAt: timestamp({ withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    foreignKey({
      name: 'project_comments_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [workProjects.organizationId, workProjects.id],
    }),
    foreignKey({
      name: 'project_comments_asset_fk',
      columns: [t.organizationId, t.assetId],
      foreignColumns: [mediaAssets.organizationId, mediaAssets.id],
    }),
    foreignKey({
      name: 'project_comments_collaborator_fk',
      columns: [t.organizationId, t.authorCollaboratorId],
      foreignColumns: [projectCollaborators.organizationId, projectCollaborators.id],
    }),
    index('project_comments_project_idx').on(t.organizationId, t.projectId, t.id),
    index('project_comments_asset_idx').on(t.organizationId, t.assetId, t.id),
    check(
      'project_comments_body_check',
      sql`(${t.withdrawnAt} is null and length(${t.body}) between 1 and 5000) or (${t.withdrawnAt} is not null and ${t.body} = '')`,
    ),
    check(
      'project_comments_anchor_check',
      sql`(${t.anchorX} is null) = (${t.anchorY} is null)
        and (${t.anchorX} is null or (${t.assetId} is not null and ${t.anchorX} between 0 and 1 and ${t.anchorY} between 0 and 1))`,
    ),
  ],
);

export type MediaTag = typeof mediaTags.$inferSelect;
export type ProjectComment = typeof projectComments.$inferSelect;

/**
 * Markup on a photo (VIS-009, C.5.3): append-only revisions of a vector overlay. Coordinates are
 * fractions of the image, so the overlay fits every derivative. The original is never changed;
 * a flattened derivative is made only when sharing or printing (S14).
 */
export const mediaAnnotationRevisions = pgTable(
  'media_annotation_revisions',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    assetId: uuid().notNull(),
    revision: integer().notNull(),
    /** Validated by the API contract: shapes, points, colours and text. */
    objects: jsonb().$type<unknown[]>().notNull(),
    /** Whether customer-facing exports may include this markup (C.5.4). */
    shareable: boolean().notNull().default(false),
    authorUserId: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('media_annotation_revisions_asset_revision_unique').on(
      t.organizationId,
      t.assetId,
      t.revision,
    ),
    foreignKey({
      name: 'media_annotation_revisions_asset_fk',
      columns: [t.organizationId, t.assetId],
      foreignColumns: [mediaAssets.organizationId, mediaAssets.id],
    }),
    foreignKey({
      name: 'media_annotation_revisions_author_fk',
      columns: [t.organizationId, t.authorUserId],
      foreignColumns: [memberships.organizationId, memberships.userId],
    }),
    check('media_annotation_revisions_revision_check', sql`${t.revision} >= 1`),
    check(
      'media_annotation_revisions_objects_check',
      sql`jsonb_typeof(${t.objects}) = 'array' and jsonb_array_length(${t.objects}) <= 200`,
    ),
  ],
);

export const MEDIA_REDACTION_STATUSES = ['pending', 'ready', 'failed'] as const;

/**
 * Redacted export derivatives (VIS-009, C.5.3, C.10): one for each markup revision with blur
 * areas, holding the areas as frozen, the derivative's key and how it was made. Customer-facing
 * exports use the derivative, never the original's pixels. Rows are never deleted, so every
 * shared copy keeps its provenance.
 */
export const mediaRedactions = pgTable(
  'media_redactions',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    assetId: uuid().notNull(),
    revision: integer().notNull(),
    /** Blur areas in fractions of the upright image, as the revision stored them. */
    regions: jsonb().$type<{ x: number; y: number; width: number; height: number }[]>().notNull(),
    status: text({ enum: MEDIA_REDACTION_STATUSES }).notNull().default('pending'),
    objectKey: text().notNull(),
    width: integer(),
    height: integer(),
    sizeBytes: bigint({ mode: 'number' }),
    /** The recipe and source, for provenance (C.10). */
    settings: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    failureReason: text(),
    processedAt: timestamp({ withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    unique('media_redactions_revision_unique').on(t.organizationId, t.assetId, t.revision),
    foreignKey({
      name: 'media_redactions_revision_fk',
      columns: [t.organizationId, t.assetId, t.revision],
      foreignColumns: [
        mediaAnnotationRevisions.organizationId,
        mediaAnnotationRevisions.assetId,
        mediaAnnotationRevisions.revision,
      ],
    }),
    check('media_redactions_status_check', sql`${t.status} in ('pending', 'ready', 'failed')`),
    check(
      'media_redactions_regions_check',
      sql`jsonb_typeof(${t.regions}) = 'array' and jsonb_array_length(${t.regions}) between 1 and 200`,
    ),
    check(
      'media_redactions_ready_check',
      sql`${t.status} <> 'ready' or (${t.width} is not null and ${t.height} is not null and ${t.sizeBytes} is not null)`,
    ),
    check(
      'media_redactions_key_check',
      sql`${t.objectKey} like 'organizations/' || ${t.organizationId}::text || '/media/' || ${t.assetId}::text || '/%'`,
    ),
  ],
);

export type MediaRedaction = typeof mediaRedactions.$inferSelect;

export const MEDIA_TEXT_SCAN_STATUSES = ['pending', 'ready', 'failed'] as const;

/**
 * VIS-008: text read from a photo by OCR, one current reading per photo. `rawText` is what the
 * engine read; `text` is what people corrected it to, and what media search matches. A rescan
 * starts a new attempt and replaces both.
 */
export const mediaTextScans = pgTable(
  'media_text_scans',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    assetId: uuid().notNull(),
    status: text({ enum: MEDIA_TEXT_SCAN_STATUSES }).notNull().default('pending'),
    attempt: integer().notNull().default(1),
    engine: text(),
    rawText: text(),
    text: text(),
    /** The engine's mean word confidence, 0–100. */
    confidence: integer(),
    failureReason: text(),
    requestedByUserId: uuid()
      .notNull()
      .references(() => users.id),
    editedByUserId: uuid().references(() => users.id),
    editedAt: timestamp({ withTimezone: true }),
    processedAt: timestamp({ withTimezone: true }),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('media_text_scans_asset_unique').on(t.organizationId, t.assetId),
    foreignKey({
      name: 'media_text_scans_asset_fk',
      columns: [t.organizationId, t.assetId],
      foreignColumns: [mediaAssets.organizationId, mediaAssets.id],
    }),
    index('media_text_scans_pending_idx')
      .on(t.organizationId, t.createdAt)
      .where(sql`${t.status} = 'pending'`),
    check('media_text_scans_status_check', sql`${t.status} in ('pending', 'ready', 'failed')`),
    check(
      'media_text_scans_ready_check',
      sql`${t.status} <> 'ready' or (${t.text} is not null and ${t.rawText} is not null)`,
    ),
    check(
      'media_text_scans_text_check',
      sql`(${t.text} is null or length(${t.text}) <= 5000) and (${t.rawText} is null or length(${t.rawText}) <= 5000)`,
    ),
    check(
      'media_text_scans_confidence_check',
      sql`${t.confidence} is null or ${t.confidence} between 0 and 100`,
    ),
  ],
);

export type MediaTextScan = typeof mediaTextScans.$inferSelect;

/**
 * A before/after pair (VIS-007, C.5.4) in a project. Customer-facing exports use only pairs
 * approved for the customer, in position order.
 */
export const mediaComparisons = pgTable(
  'media_comparisons',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    projectId: uuid().notNull(),
    title: text().notNull(),
    caption: text().notNull().default(''),
    beforeAssetId: uuid().notNull(),
    afterAssetId: uuid().notNull(),
    position: integer().notNull(),
    customerVisible: boolean().notNull().default(false),
    createdByUserId: uuid().notNull(),
    archivedAt: timestamp({ withTimezone: true }),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('media_comparisons_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'media_comparisons_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [workProjects.organizationId, workProjects.id],
    }),
    foreignKey({
      name: 'media_comparisons_before_fk',
      columns: [t.organizationId, t.beforeAssetId],
      foreignColumns: [mediaAssets.organizationId, mediaAssets.id],
    }),
    foreignKey({
      name: 'media_comparisons_after_fk',
      columns: [t.organizationId, t.afterAssetId],
      foreignColumns: [mediaAssets.organizationId, mediaAssets.id],
    }),
    foreignKey({
      name: 'media_comparisons_creator_fk',
      columns: [t.organizationId, t.createdByUserId],
      foreignColumns: [memberships.organizationId, memberships.userId],
    }),
    index('media_comparisons_project_idx').on(t.organizationId, t.projectId, t.position),
    check('media_comparisons_distinct_check', sql`${t.beforeAssetId} <> ${t.afterAssetId}`),
    check('media_comparisons_title_check', sql`length(${t.title}) between 1 and 120`),
    check('media_comparisons_caption_check', sql`length(${t.caption}) <= 1000`),
  ],
);

export type MediaAnnotationRevision = typeof mediaAnnotationRevisions.$inferSelect;
export type MediaComparison = typeof mediaComparisons.$inferSelect;

/** Albums (VIS-013): named sets of a project's media, e.g. "Roof" or "Final walkthrough". */
export const mediaAlbums = pgTable(
  'media_albums',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    projectId: uuid().notNull(),
    name: text().notNull(),
    description: text().notNull().default(''),
    createdByUserId: uuid().notNull(),
    archivedAt: timestamp({ withTimezone: true }),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('media_albums_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'media_albums_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [workProjects.organizationId, workProjects.id],
    }),
    foreignKey({
      name: 'media_albums_creator_fk',
      columns: [t.organizationId, t.createdByUserId],
      foreignColumns: [memberships.organizationId, memberships.userId],
    }),
    index('media_albums_project_idx').on(t.organizationId, t.projectId),
    check('media_albums_name_check', sql`length(${t.name}) between 1 and 80`),
    check('media_albums_description_check', sql`length(${t.description}) <= 1000`),
  ],
);

export const mediaAlbumItems = pgTable(
  'media_album_items',
  {
    organizationId: organizationId().references(() => organizations.id),
    albumId: uuid().notNull(),
    assetId: uuid().notNull(),
    addedByUserId: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.albumId, t.assetId] }),
    foreignKey({
      name: 'media_album_items_album_fk',
      columns: [t.organizationId, t.albumId],
      foreignColumns: [mediaAlbums.organizationId, mediaAlbums.id],
    }),
    foreignKey({
      name: 'media_album_items_asset_fk',
      columns: [t.organizationId, t.assetId],
      foreignColumns: [mediaAssets.organizationId, mediaAssets.id],
    }),
    foreignKey({
      name: 'media_album_items_adder_fk',
      columns: [t.organizationId, t.addedByUserId],
      foreignColumns: [memberships.organizationId, memberships.userId],
    }),
    index('media_album_items_asset_idx').on(t.organizationId, t.assetId),
  ],
);

export type MediaAlbum = typeof mediaAlbums.$inferSelect;
