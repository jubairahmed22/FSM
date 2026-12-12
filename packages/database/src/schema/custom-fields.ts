import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core';
import { id, organizationId, timestamps } from './columns.js';
import { organizations } from './tenancy.js';

export const CUSTOM_FIELD_ENTITY_VALUES = ['customer', 'job'] as const;
export const CUSTOM_FIELD_TYPE_VALUES = [
  'text',
  'long_text',
  'number',
  'date',
  'checkbox',
  'select',
] as const;

/**
 * CRM-006 / CFG-002 (ADR-0004): fields an organization adds to customers or jobs. Values live in
 * the record's `custom_fields` object keyed by this id. The type never changes; select options
 * keep stable keys and are archived rather than removed, and so is the field itself.
 */
export const customFieldDefinitions = pgTable(
  'custom_field_definitions',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    entity: text({ enum: CUSTOM_FIELD_ENTITY_VALUES }).notNull(),
    label: text().notNull(),
    fieldType: text({ enum: CUSTOM_FIELD_TYPE_VALUES }).notNull(),
    helpText: text().notNull().default(''),
    required: boolean().notNull().default(false),
    /** `field`: technicians see it on their visits (jobs) too; `office`: office screens only. */
    visibility: text({ enum: ['office', 'field'] })
      .notNull()
      .default('office'),
    options: jsonb()
      .$type<{ key: string; label: string; archived: boolean }[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    position: integer().notNull().default(0),
    status: text({ enum: ['active', 'archived'] })
      .notNull()
      .default('active'),
    archivedAt: timestamp({ withTimezone: true }),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('custom_field_definitions_org_id_unique').on(t.organizationId, t.id),
    check('custom_field_definitions_entity_check', sql`${t.entity} in ('customer', 'job')`),
    check(
      'custom_field_definitions_type_check',
      sql`${t.fieldType} in ('text', 'long_text', 'number', 'date', 'checkbox', 'select')`,
    ),
    check('custom_field_definitions_visibility_check', sql`${t.visibility} in ('office', 'field')`),
    check('custom_field_definitions_status_check', sql`${t.status} in ('active', 'archived')`),
    check('custom_field_definitions_label_check', sql`length(${t.label}) between 1 and 80`),
    check('custom_field_definitions_help_check', sql`length(${t.helpText}) <= 200`),
    check('custom_field_definitions_options_check', sql`jsonb_typeof(${t.options}) = 'array'`),
  ],
);
