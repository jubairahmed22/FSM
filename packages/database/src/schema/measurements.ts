import { sql } from 'drizzle-orm';
import {
  check,
  doublePrecision,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { id, organizationId, timestamps } from './columns.js';
import { users } from './identity.js';
import { mediaAssets, workProjects } from './projects.js';
import { organizations } from './tenancy.js';

/** Mirrors MEASUREMENT_METHODS and MEASUREMENT_UNITS in @fsm/domain (the API test checks they match). */
export const PROJECT_MEASUREMENT_METHODS = [
  'tape',
  'laser',
  'wheel',
  'lidar_scan',
  'ar_estimate',
  'plan_drawing',
  'other',
] as const;
export const PROJECT_MEASUREMENT_UNITS = [
  'mm',
  'cm',
  'm',
  'in',
  'ft',
  'yd',
  'm2',
  'ft2',
  'm3',
  'ft3',
] as const;

/**
 * VIS-028: a measurement recorded on a work project. Browsers cannot reach LiDAR, so values are
 * measured by hand or imported from a scanning app; each one records its method and, for sensor
 * methods, the device. A scan or drawing file uploaded to the project can be linked as the
 * source. Measurements are archived, never deleted.
 */
export const projectMeasurements = pgTable(
  'project_measurements',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    projectId: uuid().notNull(),
    label: text().notNull(),
    value: doublePrecision().notNull(),
    unit: text({ enum: PROJECT_MEASUREMENT_UNITS }).notNull(),
    method: text({ enum: PROJECT_MEASUREMENT_METHODS }).notNull(),
    device: text(),
    note: text(),
    sourceMediaId: uuid(),
    createdByUserId: uuid()
      .notNull()
      .references(() => users.id),
    updatedByUserId: uuid().references(() => users.id),
    archivedAt: timestamp({ withTimezone: true }),
    archivedByUserId: uuid().references(() => users.id),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    foreignKey({
      name: 'project_measurements_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [workProjects.organizationId, workProjects.id],
    }),
    foreignKey({
      name: 'project_measurements_source_media_fk',
      columns: [t.organizationId, t.sourceMediaId],
      foreignColumns: [mediaAssets.organizationId, mediaAssets.id],
    }),
    index('project_measurements_org_project_idx').on(t.organizationId, t.projectId, t.id),
    check('project_measurements_value_check', sql`${t.value} > 0 and ${t.value} <= 1000000`),
    check(
      'project_measurements_unit_check',
      sql.raw(`unit in (${PROJECT_MEASUREMENT_UNITS.map((u) => `'${u}'`).join(', ')})`),
    ),
    check(
      'project_measurements_method_check',
      sql.raw(`method in (${PROJECT_MEASUREMENT_METHODS.map((m) => `'${m}'`).join(', ')})`),
    ),
    check(
      'project_measurements_device_check',
      sql`${t.method} not in ('laser', 'lidar_scan', 'ar_estimate') or ${t.device} is not null`,
    ),
    check('project_measurements_label_check', sql`length(${t.label}) between 1 and 120`),
  ],
);

export type ProjectMeasurement = typeof projectMeasurements.$inferSelect;
