import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { id, organizationId, timestamps } from './columns.js';
import { users } from './identity.js';
import { organizations } from './tenancy.js';
import { serviceLocations } from './crm.js';
import { jobs } from './jobs.js';

export const ASSET_STATUSES = ['active', 'archived'] as const;
export const ASSET_EVENT_TYPES = ['maintenance', 'repair', 'inspection', 'note'] as const;

/**
 * JOB-008: equipment serviced at a location (a boiler, an AC unit, a pump). The customer is
 * the location's customer: nothing about the customer or address is copied here.
 */
export const assets = pgTable(
  'assets',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    serviceLocationId: uuid().notNull(),
    name: text().notNull(),
    category: text().notNull().default(''),
    manufacturer: text().notNull().default(''),
    model: text().notNull().default(''),
    serialNumber: text().notNull().default(''),
    installedOn: date({ mode: 'string' }),
    warrantyExpiresOn: date({ mode: 'string' }),
    notes: text().notNull().default(''),
    status: text({ enum: ASSET_STATUSES }).notNull().default('active'),
    createdByUserId: uuid().references(() => users.id),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('assets_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'assets_location_fk',
      columns: [t.organizationId, t.serviceLocationId],
      foreignColumns: [serviceLocations.organizationId, serviceLocations.id],
    }),
    index('assets_location_idx').on(t.organizationId, t.serviceLocationId),
    check('assets_status_check', sql`${t.status} in ('active', 'archived')`),
    check('assets_name_check', sql`length(${t.name}) between 1 and 200`),
    check(
      'assets_text_check',
      sql`length(${t.category}) <= 100 and length(${t.manufacturer}) <= 100 and length(${t.model}) <= 100 and length(${t.serialNumber}) <= 100 and length(${t.notes}) <= 5000`,
    ),
    check(
      'assets_warranty_check',
      sql`${t.installedOn} is null or ${t.warrantyExpiresOn} is null or ${t.warrantyExpiresOn} >= ${t.installedOn}`,
    ),
  ],
);

/** JOB-008: equipment a job works on. The asset must be at the job's location (API-checked). */
export const jobAssets = pgTable(
  'job_assets',
  {
    organizationId: organizationId().references(() => organizations.id),
    jobId: uuid().notNull(),
    assetId: uuid().notNull(),
    linkedByUserId: uuid().references(() => users.id),
    linkedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'job_assets_pk', columns: [t.organizationId, t.jobId, t.assetId] }),
    foreignKey({
      name: 'job_assets_job_fk',
      columns: [t.organizationId, t.jobId],
      foreignColumns: [jobs.organizationId, jobs.id],
    }),
    foreignKey({
      name: 'job_assets_asset_fk',
      columns: [t.organizationId, t.assetId],
      foreignColumns: [assets.organizationId, assets.id],
    }),
    index('job_assets_asset_idx').on(t.organizationId, t.assetId),
  ],
);

/** JOB-008: maintenance and service events recorded against an asset; append-only. */
export const assetEvents = pgTable(
  'asset_events',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    assetId: uuid().notNull(),
    type: text({ enum: ASSET_EVENT_TYPES }).notNull(),
    occurredOn: date({ mode: 'string' }).notNull(),
    description: text().notNull(),
    jobId: uuid(),
    recordedByUserId: uuid().references(() => users.id),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'asset_events_asset_fk',
      columns: [t.organizationId, t.assetId],
      foreignColumns: [assets.organizationId, assets.id],
    }),
    foreignKey({
      name: 'asset_events_job_fk',
      columns: [t.organizationId, t.jobId],
      foreignColumns: [jobs.organizationId, jobs.id],
    }),
    index('asset_events_asset_idx').on(t.organizationId, t.assetId, t.occurredOn),
    check(
      'asset_events_type_check',
      sql`${t.type} in ('maintenance', 'repair', 'inspection', 'note')`,
    ),
    check('asset_events_description_check', sql`length(${t.description}) between 1 and 2000`),
  ],
);
