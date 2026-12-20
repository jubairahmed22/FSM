import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { bytea, id, organizationId, timestamps } from './columns.js';
import { users } from './identity.js';
import { mediaAssets, mediaComparisons, mediaRedactions, workProjects } from './projects.js';
import { memberships, organizations } from './tenancy.js';

export interface ShareWatermark {
  position: string;
  scalePercent: number;
  opacityPercent: number;
  /** The logo object at the time of sharing; a later logo change does not alter the link. */
  logoKey: string;
  profileVersion: number;
}

// Mirrors @fsm/domain reports.ts (this package does not depend on the domain package).
export const REPORT_TEMPLATES = ['completion', 'inspection', 'progress', 'damage'] as const;
export const REPORT_REVISION_STATES = [
  'pending_review',
  'approved',
  'superseded',
  'revoked',
] as const;
export const REPORT_PDF_STATUSES = ['pending', 'ready', 'failed'] as const;
export const REPORT_ITEM_KINDS = ['photo', 'comparison'] as const;
export const REPORT_SIGNATURE_INTENTS = ['approve', 'acknowledge', 'accept_completion'] as const;
export const REPORT_SIGNER_ROLES = ['customer', 'site_contact', 'other'] as const;
export const SHARE_LINK_KINDS = ['report', 'gallery'] as const;
export const SHARE_ACCESS_OUTCOMES = [
  'viewed',
  'downloaded',
  'denied_expired',
  'denied_revoked',
  'denied_passcode',
  'signed',
] as const;

/**
 * A photo report of a work project (VIS-021, C.5.7): the editable draft. Generating makes an
 * immutable revision; the draft stays editable for the next one.
 */
export const projectReports = pgTable(
  'project_reports',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    projectId: uuid().notNull(),
    template: text({ enum: REPORT_TEMPLATES }).notNull(),
    title: text().notNull(),
    summary: text().notNull().default(''),
    /** Show job number, title and service location on the cover. */
    includeJobFacts: boolean().notNull().default(true),
    /** VIS-010: draw the company logo on every photo of the PDF. */
    watermark: boolean().notNull().default(false),
    createdByUserId: uuid().notNull(),
    archivedAt: timestamp({ withTimezone: true }),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('project_reports_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'project_reports_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [workProjects.organizationId, workProjects.id],
    }),
    foreignKey({
      name: 'project_reports_creator_fk',
      columns: [t.organizationId, t.createdByUserId],
      foreignColumns: [memberships.organizationId, memberships.userId],
    }),
    index('project_reports_project_idx').on(t.organizationId, t.projectId),
    check(
      'project_reports_template_check',
      sql`${t.template} in ('completion', 'inspection', 'progress', 'damage')`,
    ),
    check('project_reports_title_check', sql`length(${t.title}) between 1 and 200`),
    check('project_reports_summary_check', sql`length(${t.summary}) <= 10000`),
  ],
);

/** The photos and before/after pairs of a report draft, in order, with report captions. */
export const reportItems = pgTable(
  'report_items',
  {
    organizationId: organizationId().references(() => organizations.id),
    reportId: uuid().notNull(),
    position: integer().notNull(),
    kind: text({ enum: REPORT_ITEM_KINDS }).notNull(),
    assetId: uuid(),
    comparisonId: uuid(),
    caption: text().notNull().default(''),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.reportId, t.position] }),
    foreignKey({
      name: 'report_items_report_fk',
      columns: [t.organizationId, t.reportId],
      foreignColumns: [projectReports.organizationId, projectReports.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'report_items_asset_fk',
      columns: [t.organizationId, t.assetId],
      foreignColumns: [mediaAssets.organizationId, mediaAssets.id],
    }),
    foreignKey({
      name: 'report_items_comparison_fk',
      columns: [t.organizationId, t.comparisonId],
      foreignColumns: [mediaComparisons.organizationId, mediaComparisons.id],
    }),
    check('report_items_position_check', sql`${t.position} between 0 and 59`),
    check(
      'report_items_kind_check',
      sql`(${t.kind} = 'photo' and ${t.assetId} is not null and ${t.comparisonId} is null) or (${t.kind} = 'comparison' and ${t.comparisonId} is not null and ${t.assetId} is null)`,
    ),
    check('report_items_caption_check', sql`length(${t.caption}) <= 2000`),
  ],
);

/**
 * A generated, immutable report revision (C.5.7). `content` is the frozen customer-facing
 * snapshot; the worker renders it to the PDF at `pdf_key`. Source media are listed in
 * `report_revision_media` for provenance. Only `state`, review fields and the PDF result change.
 */
export const reportRevisions = pgTable(
  'report_revisions',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    reportId: uuid().notNull(),
    revision: integer().notNull(),
    state: text({ enum: REPORT_REVISION_STATES }).notNull().default('pending_review'),
    content: jsonb().notNull(),
    pdfStatus: text({ enum: REPORT_PDF_STATUSES }).notNull().default('pending'),
    pdfKey: text(),
    pdfSha256: text(),
    pdfSizeBytes: bigint({ mode: 'number' }),
    pdfFailure: text(),
    createdByUserId: uuid().notNull(),
    reviewedByUserId: uuid(),
    reviewedAt: timestamp({ withTimezone: true }),
    revokedReason: text(),
    ...timestamps(),
  },
  (t) => [
    unique('report_revisions_org_id_unique').on(t.organizationId, t.id),
    unique('report_revisions_report_revision_unique').on(t.organizationId, t.reportId, t.revision),
    foreignKey({
      name: 'report_revisions_report_fk',
      columns: [t.organizationId, t.reportId],
      foreignColumns: [projectReports.organizationId, projectReports.id],
    }),
    foreignKey({
      name: 'report_revisions_creator_fk',
      columns: [t.organizationId, t.createdByUserId],
      foreignColumns: [memberships.organizationId, memberships.userId],
    }),
    foreignKey({
      name: 'report_revisions_reviewer_fk',
      columns: [t.organizationId, t.reviewedByUserId],
      foreignColumns: [memberships.organizationId, memberships.userId],
    }),
    check('report_revisions_revision_check', sql`${t.revision} >= 1`),
    check(
      'report_revisions_state_check',
      sql`${t.state} in ('pending_review', 'approved', 'superseded', 'revoked')`,
    ),
    check(
      'report_revisions_pdf_status_check',
      sql`${t.pdfStatus} in ('pending', 'ready', 'failed')`,
    ),
    check(
      'report_revisions_pdf_ready_check',
      sql`(${t.pdfStatus} = 'ready') = (${t.pdfKey} is not null and ${t.pdfSha256} is not null)`,
    ),
    check(
      'report_revisions_pdf_key_check',
      sql`${t.pdfKey} is null or ${t.pdfKey} = 'organizations/' || ${t.organizationId}::text || '/reports/' || ${t.reportId}::text || '/r' || ${t.revision}::text || '.pdf'`,
    ),
    check(
      'report_revisions_approved_check',
      sql`${t.state} = 'pending_review' or ${t.state} = 'revoked' or (${t.reviewedByUserId} is not null and ${t.reviewedAt} is not null and ${t.pdfStatus} = 'ready')`,
    ),
    check(
      'report_revisions_revoked_check',
      sql`(${t.state} = 'revoked') = (${t.revokedReason} is not null)`,
    ),
  ],
);

/** Provenance: the source media each revision was built from (C.5.7). */
export const reportRevisionMedia = pgTable(
  'report_revision_media',
  {
    organizationId: organizationId().references(() => organizations.id),
    revisionId: uuid().notNull(),
    assetId: uuid().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.revisionId, t.assetId] }),
    foreignKey({
      name: 'report_revision_media_revision_fk',
      columns: [t.organizationId, t.revisionId],
      foreignColumns: [reportRevisions.organizationId, reportRevisions.id],
    }),
    foreignKey({
      name: 'report_revision_media_asset_fk',
      columns: [t.organizationId, t.assetId],
      foreignColumns: [mediaAssets.organizationId, mediaAssets.id],
    }),
    index('report_revision_media_asset_idx').on(t.organizationId, t.assetId),
  ],
);

/**
 * A customer share link (VIS-019, C.5.8): one approved report revision or a selected gallery of
 * one project. The token is shown once; only its SHA-256 is stored. Links always expire; an
 * optional passcode is stored as a scrypt hash. It never grants an authenticated session.
 */
export const shareLinks = pgTable(
  'share_links',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    projectId: uuid().notNull(),
    kind: text({ enum: SHARE_LINK_KINDS }).notNull(),
    reportRevisionId: uuid(),
    /** Shown to the recipient, e.g. "Kitchen photos". */
    title: text().notNull(),
    recipientEmail: text(),
    tokenHash: text().notNull().unique('share_links_token_hash_unique'),
    passcodeHash: text(),
    /** VIS-025: the recipient is asked to sign the report with this intent; null for none. */
    signatureIntent: text({ enum: REPORT_SIGNATURE_INTENTS }),
    /**
     * VIS-010: the logo placement frozen when a gallery is shared with a watermark; null for none.
     * The recipient sees only the worker-made watermarked copies (share_link_watermarks).
     */
    watermark: jsonb().$type<ShareWatermark>(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    revokedAt: timestamp({ withTimezone: true }),
    revokedByUserId: uuid(),
    /**
     * VIS-010: when the stored watermarked copies were queued for deletion, once the link was
     * turned off or expired. Null while the link is live or has no watermark.
     */
    watermarksRemovalRequestedAt: timestamp({ withTimezone: true }),
    createdByUserId: uuid().notNull(),
    lastAccessedAt: timestamp({ withTimezone: true }),
    accessCount: integer().notNull().default(0),
    ...timestamps(),
  },
  (t) => [
    unique('share_links_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'share_links_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [workProjects.organizationId, workProjects.id],
    }),
    foreignKey({
      name: 'share_links_revision_fk',
      columns: [t.organizationId, t.reportRevisionId],
      foreignColumns: [reportRevisions.organizationId, reportRevisions.id],
    }),
    foreignKey({
      name: 'share_links_creator_fk',
      columns: [t.organizationId, t.createdByUserId],
      foreignColumns: [memberships.organizationId, memberships.userId],
    }),
    foreignKey({
      name: 'share_links_revoker_fk',
      columns: [t.organizationId, t.revokedByUserId],
      foreignColumns: [memberships.organizationId, memberships.userId],
    }),
    index('share_links_project_idx').on(t.organizationId, t.projectId),
    index('share_links_revision_idx').on(t.organizationId, t.reportRevisionId),
    check('share_links_kind_check', sql`${t.kind} in ('report', 'gallery')`),
    check(
      'share_links_target_check',
      sql`(${t.kind} = 'report') = (${t.reportRevisionId} is not null)`,
    ),
    check(
      'share_links_signature_check',
      sql`${t.signatureIntent} is null or (${t.kind} = 'report' and ${t.signatureIntent} in ('approve', 'acknowledge', 'accept_completion'))`,
    ),
    check('share_links_watermark_check', sql`${t.watermark} is null or ${t.kind} = 'gallery'`),
    check('share_links_title_check', sql`length(${t.title}) between 1 and 200`),
    check('share_links_token_hash_check', sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
    check(
      'share_links_expiry_check',
      sql`${t.expiresAt} > ${t.createdAt} and ${t.expiresAt} <= ${t.createdAt} + interval '366 days'`,
    ),
    check(
      'share_links_watermark_removal_check',
      sql`${t.watermarksRemovalRequestedAt} is null or ${t.watermark} is not null`,
    ),
    check(
      'share_links_revoked_check',
      sql`(${t.revokedAt} is null) = (${t.revokedByUserId} is null)`,
    ),
  ],
);

/**
 * The exact photos a gallery link exposes, frozen when shared: caption and the shareable markup
 * revision at that time. Later edits in the project do not leak into an existing link.
 */
export const shareLinkMedia = pgTable(
  'share_link_media',
  {
    organizationId: organizationId().references(() => organizations.id),
    linkId: uuid().notNull(),
    position: integer().notNull(),
    assetId: uuid().notNull(),
    caption: text().notNull().default(''),
    annotationRevision: integer(),
    /** The blurred copy shown instead of the photo (VIS-009); frozen like the markup. */
    redactionRevision: integer(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.linkId, t.position] }),
    unique('share_link_media_asset_unique').on(t.organizationId, t.linkId, t.assetId),
    foreignKey({
      name: 'share_link_media_link_fk',
      columns: [t.organizationId, t.linkId],
      foreignColumns: [shareLinks.organizationId, shareLinks.id],
    }),
    foreignKey({
      name: 'share_link_media_asset_fk',
      columns: [t.organizationId, t.assetId],
      foreignColumns: [mediaAssets.organizationId, mediaAssets.id],
    }),
    foreignKey({
      name: 'share_link_media_redaction_fk',
      columns: [t.organizationId, t.assetId, t.redactionRevision],
      foreignColumns: [
        mediaRedactions.organizationId,
        mediaRedactions.assetId,
        mediaRedactions.revision,
      ],
    }),
    check('share_link_media_position_check', sql`${t.position} between 0 and 99`),
  ],
);

export const SHARE_WATERMARK_STATUSES = ['pending', 'ready', 'failed', 'removed'] as const;

/**
 * VIS-010: the watermarked copy of each photo of a watermarked gallery link, made by the worker
 * from the frozen source (preview, or blurred copy) and the link's frozen logo placement.
 */
export const shareLinkWatermarks = pgTable(
  'share_link_watermarks',
  {
    organizationId: organizationId().references(() => organizations.id),
    linkId: uuid().notNull(),
    assetId: uuid().notNull(),
    objectKey: text().notNull(),
    status: text({ enum: SHARE_WATERMARK_STATUSES }).notNull().default('pending'),
    width: integer(),
    height: integer(),
    sizeBytes: bigint({ mode: 'number' }),
    failureReason: text(),
    processedAt: timestamp({ withTimezone: true }),
    ...timestamps(),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.linkId, t.assetId] }),
    unique('share_link_watermarks_key_unique').on(t.objectKey),
    foreignKey({
      name: 'share_link_watermarks_item_fk',
      columns: [t.organizationId, t.linkId, t.assetId],
      foreignColumns: [
        shareLinkMedia.organizationId,
        shareLinkMedia.linkId,
        shareLinkMedia.assetId,
      ],
    }),
    index('share_link_watermarks_pending_idx')
      .on(t.organizationId, t.linkId)
      .where(sql`${t.status} = 'pending'`),
    check(
      'share_link_watermarks_status_check',
      sql`${t.status} in ('pending', 'ready', 'failed', 'removed')`,
    ),
    check(
      'share_link_watermarks_key_check',
      sql`${t.objectKey} = 'organizations/' || ${t.organizationId}::text || '/shares/' || ${t.linkId}::text || '/' || ${t.assetId}::text || '.jpg'`,
    ),
    check(
      'share_link_watermarks_result_check',
      sql`(${t.status} = 'failed') = (${t.failureReason} is not null)
        and (${t.status} <> 'ready' or (${t.width} is not null and ${t.height} is not null and ${t.sizeBytes} is not null))`,
    ),
  ],
);

/** Append-only access history of share links (C.5.8: attempts are logged). */
export const shareAccessEvents = pgTable(
  'share_access_events',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    linkId: uuid().notNull(),
    outcome: text({ enum: SHARE_ACCESS_OUTCOMES }).notNull(),
    /** SHA-256 of the client address with a server secret; never the raw address. */
    clientHash: text(),
    userAgent: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'share_access_events_link_fk',
      columns: [t.organizationId, t.linkId],
      foreignColumns: [shareLinks.organizationId, shareLinks.id],
    }),
    index('share_access_events_link_idx').on(t.organizationId, t.linkId, t.createdAt),
    check(
      'share_access_events_outcome_check',
      sql`${t.outcome} in ('viewed', 'downloaded', 'denied_expired', 'denied_revoked', 'denied_passcode', 'signed')`,
    ),
    check('share_access_events_user_agent_check', sql`length(${t.userAgent}) <= 300`),
  ],
);

export type ProjectReport = typeof projectReports.$inferSelect;
export type ReportRevision = typeof reportRevisions.$inferSelect;
export type ShareLink = typeof shareLinks.$inferSelect;

/**
 * A signature on an approved report revision (VIS-025, C.5.7). It records who signed, in what
 * role, with what intent, the words they were shown, their consent to sign electronically and
 * the SHA-256 of the exact PDF they signed. Rows never change; a signed revision cannot be
 * revoked (a correction is a new revision).
 */
export const reportSignatures = pgTable(
  'report_signatures',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    reportId: uuid().notNull(),
    revisionId: uuid().notNull(),
    revision: integer().notNull(),
    /** The PDF hash at signing; equals the revision's `pdf_sha256`. */
    documentSha256: text().notNull(),
    signerName: text().notNull(),
    signerRole: text({ enum: REPORT_SIGNER_ROLES }).notNull(),
    intent: text({ enum: REPORT_SIGNATURE_INTENTS }).notNull(),
    statement: text().notNull(),
    consentText: text().notNull(),
    imagePng: bytea().notNull(),
    imageSha256: text().notNull(),
    capturedByUserId: uuid().references(() => users.id),
    /** Set when the recipient signed remotely through a share link; one signature per link. */
    shareLinkId: uuid(),
    ipAddress: text(),
    userAgent: text(),
    signedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('report_signatures_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'report_signatures_report_fk',
      columns: [t.organizationId, t.reportId],
      foreignColumns: [projectReports.organizationId, projectReports.id],
    }),
    foreignKey({
      name: 'report_signatures_revision_fk',
      columns: [t.organizationId, t.revisionId],
      foreignColumns: [reportRevisions.organizationId, reportRevisions.id],
    }),
    foreignKey({
      name: 'report_signatures_share_link_fk',
      columns: [t.organizationId, t.shareLinkId],
      foreignColumns: [shareLinks.organizationId, shareLinks.id],
    }),
    uniqueIndex('report_signatures_share_link_unique')
      .on(t.shareLinkId)
      .where(sql`${t.shareLinkId} is not null`),
    check(
      'report_signatures_source_check',
      sql`${t.capturedByUserId} is null or ${t.shareLinkId} is null`,
    ),
    index('report_signatures_revision_idx').on(t.organizationId, t.revisionId),
    check('report_signatures_name_check', sql`char_length(${t.signerName}) between 1 and 120`),
    check(
      'report_signatures_role_check',
      sql`${t.signerRole} in ('customer', 'site_contact', 'other')`,
    ),
    check(
      'report_signatures_intent_check',
      sql`${t.intent} in ('approve', 'acknowledge', 'accept_completion')`,
    ),
    check('report_signatures_statement_check', sql`char_length(${t.statement}) between 1 and 2000`),
    check('report_signatures_consent_check', sql`char_length(${t.consentText}) between 1 and 1000`),
    check('report_signatures_image_check', sql`octet_length(${t.imagePng}) between 8 and 300000`),
    check('report_signatures_hash_check', sql`${t.imageSha256} ~ '^[0-9a-f]{64}$'`),
    check('report_signatures_document_check', sql`${t.documentSha256} ~ '^[0-9a-f]{64}$'`),
    check('report_signatures_user_agent_check', sql`char_length(${t.userAgent}) <= 500`),
  ],
);
