import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { id, organizationId, timestamps } from './columns.js';
import { users } from './identity.js';
import { mediaAssets, mediaComparisons, workProjects } from './projects.js';
import { organizations } from './tenancy.js';

export const SHOWCASE_STATUSES = ['draft', 'published'] as const;
export const SHOWCASE_LOCATION_DISPLAYS = ['hidden', 'city'] as const;
export const SHOWCASE_CONSENT_STATUSES = [
  'not_recorded',
  'granted',
  'declined',
  'withdrawn',
] as const;
export const SHOWCASE_CONSENT_METHODS = ['written', 'email', 'verbal', 'portal'] as const;
export const SHOWCASE_ITEM_KINDS = ['photo', 'pair'] as const;

/**
 * VIS-029 / C.5.9: a curated public page of one project's photos. It is shown only while
 * published, and publishing needs recorded customer consent; withdrawing consent unpublishes
 * it. The public token is random so pages cannot be enumerated; it is not a secret, because a
 * published showcase is meant to be shared. Search engines may index it only when `indexable`.
 */
export const showcases = pgTable(
  'showcases',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    projectId: uuid().notNull(),
    title: text().notNull(),
    description: text().notNull().default(''),
    serviceCategory: text().notNull().default(''),
    locationDisplay: text({ enum: SHOWCASE_LOCATION_DISPLAYS }).notNull().default('hidden'),
    consentStatus: text({ enum: SHOWCASE_CONSENT_STATUSES }).notNull().default('not_recorded'),
    consentMethod: text({ enum: SHOWCASE_CONSENT_METHODS }),
    consentNote: text().notNull().default(''),
    consentRecordedAt: timestamp({ withTimezone: true }),
    consentRecordedByUserId: uuid().references(() => users.id),
    status: text({ enum: SHOWCASE_STATUSES }).notNull().default('draft'),
    publicToken: text().notNull(),
    indexable: boolean().notNull().default(false),
    publishedAt: timestamp({ withTimezone: true }),
    publishedByUserId: uuid().references(() => users.id),
    archivedAt: timestamp({ withTimezone: true }),
    createdByUserId: uuid()
      .notNull()
      .references(() => users.id),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('showcases_org_id_unique').on(t.organizationId, t.id),
    unique('showcases_public_token_unique').on(t.publicToken),
    foreignKey({
      name: 'showcases_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [workProjects.organizationId, workProjects.id],
    }),
    index('showcases_org_project_idx').on(t.organizationId, t.projectId),
    check('showcases_title_check', sql`length(${t.title}) between 1 and 120`),
    check('showcases_description_check', sql`length(${t.description}) <= 2000`),
    check('showcases_category_check', sql`length(${t.serviceCategory}) <= 60`),
    check('showcases_consent_note_check', sql`length(${t.consentNote}) <= 500`),
    check(
      'showcases_published_consent_check',
      sql`${t.status} <> 'published' or (${t.consentStatus} = 'granted' and ${t.archivedAt} is null and ${t.publishedAt} is not null)`,
    ),
    check(
      'showcases_consent_recorded_check',
      sql`${t.consentStatus} = 'not_recorded' or (${t.consentRecordedAt} is not null and ${t.consentMethod} is not null)`,
    ),
  ],
);

/**
 * A photo or before/after pair in a showcase, with its own public caption (the internal photo
 * caption is never shown). Only approved items are shown; approval freezes which blurred copy
 * of each photo is used (VIS-009), so later markup edits never reach the page unseen.
 */
export const showcaseItems = pgTable(
  'showcase_items',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    showcaseId: uuid().notNull(),
    kind: text({ enum: SHOWCASE_ITEM_KINDS }).notNull(),
    assetId: uuid().notNull(),
    pairedAssetId: uuid(),
    comparisonId: uuid(),
    caption: text().notNull().default(''),
    position: integer().notNull(),
    approvedAt: timestamp({ withTimezone: true }),
    approvedByUserId: uuid().references(() => users.id),
    redactionRevision: integer(),
    pairedRedactionRevision: integer(),
    addedByUserId: uuid()
      .notNull()
      .references(() => users.id),
    ...timestamps(),
  },
  (t) => [
    foreignKey({
      name: 'showcase_items_showcase_fk',
      columns: [t.organizationId, t.showcaseId],
      foreignColumns: [showcases.organizationId, showcases.id],
    }),
    foreignKey({
      name: 'showcase_items_asset_fk',
      columns: [t.organizationId, t.assetId],
      foreignColumns: [mediaAssets.organizationId, mediaAssets.id],
    }),
    foreignKey({
      name: 'showcase_items_paired_asset_fk',
      columns: [t.organizationId, t.pairedAssetId],
      foreignColumns: [mediaAssets.organizationId, mediaAssets.id],
    }),
    foreignKey({
      name: 'showcase_items_comparison_fk',
      columns: [t.organizationId, t.comparisonId],
      foreignColumns: [mediaComparisons.organizationId, mediaComparisons.id],
    }),
    index('showcase_items_showcase_idx').on(t.organizationId, t.showcaseId, t.position),
    check(
      'showcase_items_kind_check',
      sql`(${t.kind} = 'photo' and ${t.pairedAssetId} is null and ${t.comparisonId} is null) or (${t.kind} = 'pair' and ${t.pairedAssetId} is not null and ${t.comparisonId} is not null)`,
    ),
    check('showcase_items_caption_check', sql`length(${t.caption}) <= 300`),
    check(
      'showcase_items_approval_check',
      sql`(${t.approvedAt} is null) = (${t.approvedByUserId} is null)`,
    ),
  ],
);
