import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { bytea, id, organizationId, timestamps } from './columns.js';
import { users } from './identity.js';
import { jobs, jobVisits } from './jobs.js';
import { mediaAssets, workProjects } from './projects.js';
import { memberships, organizations } from './tenancy.js';

/** A template field as stored; the shape is validated by @fsm/domain checklists. */
export type StoredChecklistField = Record<string, unknown>;

export const CHECKLIST_RUN_STATUSES = ['open', 'submitted', 'cancelled'] as const;
export const TASK_STATUSES = ['open', 'done', 'cancelled'] as const;
export const TASK_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export const SIGNER_ROLES = ['customer', 'site_contact', 'other'] as const;

/**
 * Reusable checklist templates (VIS-016). The draft is edited freely; publishing copies it to
 * an immutable numbered version that runs point at.
 */
export const checklistTemplates = pgTable(
  'checklist_templates',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    name: text().notNull(),
    description: text().notNull().default(''),
    draftFields: jsonb()
      .$type<StoredChecklistField[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** The newest published version number, or null before the first publish. */
    publishedVersion: integer(),
    archivedAt: timestamp({ withTimezone: true }),
    createdByUserId: uuid().references(() => users.id),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('checklist_templates_org_id_unique').on(t.organizationId, t.id),
    index('checklist_templates_org_name_idx').on(t.organizationId, t.name),
    check('checklist_templates_name_check', sql`char_length(${t.name}) between 1 and 120`),
    check('checklist_templates_fields_check', sql`jsonb_typeof(${t.draftFields}) = 'array'`),
  ],
);

/** A published template version. Rows never change (REVOKE UPDATE in the migration). */
export const checklistTemplateVersions = pgTable(
  'checklist_template_versions',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    templateId: uuid().notNull(),
    number: integer().notNull(),
    name: text().notNull(),
    fields: jsonb().$type<StoredChecklistField[]>().notNull(),
    publishedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    publishedByUserId: uuid().references(() => users.id),
  },
  (t) => [
    unique('checklist_template_versions_org_id_unique').on(t.organizationId, t.id),
    unique('checklist_template_versions_number_unique').on(
      t.organizationId,
      t.templateId,
      t.number,
    ),
    foreignKey({
      name: 'checklist_template_versions_template_fk',
      columns: [t.organizationId, t.templateId],
      foreignColumns: [checklistTemplates.organizationId, checklistTemplates.id],
    }),
    check('checklist_template_versions_number_check', sql`${t.number} >= 1`),
  ],
);

/**
 * A checklist being filled in on a job, optionally for one visit (VIS-016, JOB-004). Required
 * runs block completing that visit and the job (JOB-005).
 */
export const checklistRuns = pgTable(
  'checklist_runs',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    projectId: uuid().notNull(),
    jobId: uuid().notNull(),
    visitId: uuid(),
    templateVersionId: uuid().notNull(),
    required: boolean().notNull().default(true),
    status: text({ enum: CHECKLIST_RUN_STATUSES }).notNull().default('open'),
    submittedAt: timestamp({ withTimezone: true }),
    submittedByUserId: uuid().references(() => users.id),
    cancelledAt: timestamp({ withTimezone: true }),
    cancelledByUserId: uuid().references(() => users.id),
    cancelReason: text(),
    createdByUserId: uuid().references(() => users.id),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('checklist_runs_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'checklist_runs_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [workProjects.organizationId, workProjects.id],
    }),
    foreignKey({
      name: 'checklist_runs_job_fk',
      columns: [t.organizationId, t.jobId],
      foreignColumns: [jobs.organizationId, jobs.id],
    }),
    foreignKey({
      name: 'checklist_runs_visit_fk',
      columns: [t.organizationId, t.visitId],
      foreignColumns: [jobVisits.organizationId, jobVisits.id],
    }),
    foreignKey({
      name: 'checklist_runs_version_fk',
      columns: [t.organizationId, t.templateVersionId],
      foreignColumns: [checklistTemplateVersions.organizationId, checklistTemplateVersions.id],
    }),
    index('checklist_runs_job_idx').on(t.organizationId, t.jobId),
    index('checklist_runs_visit_idx').on(t.organizationId, t.visitId),
    check('checklist_runs_status_check', sql`${t.status} in ('open', 'submitted', 'cancelled')`),
    check(
      'checklist_runs_submitted_check',
      sql`(${t.status} = 'submitted') = (${t.submittedAt} is not null)`,
    ),
    check(
      'checklist_runs_cancelled_check',
      sql`(${t.status} = 'cancelled') = (${t.cancelledAt} is not null and ${t.cancelReason} is not null)`,
    ),
  ],
);

/** The current answer to one field of a run; every change is audited. */
export const checklistResponses = pgTable(
  'checklist_responses',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    runId: uuid().notNull(),
    fieldKey: text().notNull(),
    value: jsonb(),
    /** Photo evidence: media of the run's project. */
    mediaIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    /** An audited exception that satisfies a required field without the answer. */
    exceptionReason: text(),
    exceptionByUserId: uuid().references(() => users.id),
    answeredByUserId: uuid().references(() => users.id),
    /** The device's time for field answers; the server's is `updated_at`. */
    answeredAt: timestamp({ withTimezone: true }).notNull(),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('checklist_responses_field_unique').on(t.organizationId, t.runId, t.fieldKey),
    foreignKey({
      name: 'checklist_responses_run_fk',
      columns: [t.organizationId, t.runId],
      foreignColumns: [checklistRuns.organizationId, checklistRuns.id],
    }),
    check('checklist_responses_media_check', sql`cardinality(${t.mediaIds}) <= 20`),
    check(
      'checklist_responses_exception_check',
      sql`(${t.exceptionReason} is null) = (${t.exceptionByUserId} is null)`,
    ),
  ],
);

/**
 * A signature captured on a job (TEC-005). It records who signed, in what role, for what
 * purpose and the statement they saw; it is evidence of acknowledgement, not a legal
 * guarantee. Rows never change.
 */
export const signatures = pgTable(
  'signatures',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    projectId: uuid().notNull(),
    jobId: uuid().notNull(),
    visitId: uuid(),
    signerName: text().notNull(),
    signerRole: text({ enum: SIGNER_ROLES }).notNull(),
    purpose: text().notNull(),
    statement: text().notNull(),
    imagePng: bytea().notNull(),
    imageSha256: text().notNull(),
    /** The device's time of signing. */
    signedAt: timestamp({ withTimezone: true }).notNull(),
    capturedByUserId: uuid().references(() => users.id),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('signatures_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'signatures_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [workProjects.organizationId, workProjects.id],
    }),
    foreignKey({
      name: 'signatures_job_fk',
      columns: [t.organizationId, t.jobId],
      foreignColumns: [jobs.organizationId, jobs.id],
    }),
    foreignKey({
      name: 'signatures_visit_fk',
      columns: [t.organizationId, t.visitId],
      foreignColumns: [jobVisits.organizationId, jobVisits.id],
    }),
    index('signatures_job_idx').on(t.organizationId, t.jobId),
    check('signatures_name_check', sql`char_length(${t.signerName}) between 1 and 120`),
    check('signatures_purpose_check', sql`char_length(${t.purpose}) between 1 and 200`),
    check('signatures_statement_check', sql`char_length(${t.statement}) <= 2000`),
    check('signatures_role_check', sql`${t.signerRole} in ('customer', 'site_contact', 'other')`),
    check('signatures_image_check', sql`octet_length(${t.imagePng}) between 8 and 300000`),
    check('signatures_hash_check', sql`${t.imageSha256} ~ '^[0-9a-f]{64}$'`),
  ],
);

/**
 * One-off project tasks (VIS-015), optionally on a visit or anchored to a point on a photo
 * (coordinates from 0 to 1 across the image).
 */
export const projectTasks = pgTable(
  'project_tasks',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    projectId: uuid().notNull(),
    visitId: uuid(),
    mediaId: uuid(),
    anchorX: doublePrecision(),
    anchorY: doublePrecision(),
    title: text().notNull(),
    details: text().notNull().default(''),
    priority: text({ enum: TASK_PRIORITIES }).notNull().default('normal'),
    assigneeUserId: uuid(),
    dueAt: timestamp({ withTimezone: true }),
    status: text({ enum: TASK_STATUSES }).notNull().default('open'),
    completedAt: timestamp({ withTimezone: true }),
    completedByUserId: uuid().references(() => users.id),
    createdByUserId: uuid().references(() => users.id),
    version: integer().notNull().default(1),
    ...timestamps(),
  },
  (t) => [
    unique('project_tasks_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'project_tasks_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [workProjects.organizationId, workProjects.id],
    }),
    foreignKey({
      name: 'project_tasks_visit_fk',
      columns: [t.organizationId, t.visitId],
      foreignColumns: [jobVisits.organizationId, jobVisits.id],
    }),
    foreignKey({
      name: 'project_tasks_media_fk',
      columns: [t.organizationId, t.mediaId],
      foreignColumns: [mediaAssets.organizationId, mediaAssets.id],
    }),
    foreignKey({
      name: 'project_tasks_assignee_fk',
      columns: [t.organizationId, t.assigneeUserId],
      foreignColumns: [memberships.organizationId, memberships.userId],
    }),
    index('project_tasks_project_idx').on(t.organizationId, t.projectId, t.status),
    index('project_tasks_assignee_idx').on(t.organizationId, t.assigneeUserId, t.status),
    check('project_tasks_title_check', sql`char_length(${t.title}) between 1 and 200`),
    check('project_tasks_details_check', sql`char_length(${t.details}) <= 5000`),
    check('project_tasks_status_check', sql`${t.status} in ('open', 'done', 'cancelled')`),
    check(
      'project_tasks_priority_check',
      sql`${t.priority} in ('low', 'normal', 'high', 'urgent')`,
    ),
    check('project_tasks_done_check', sql`(${t.status} = 'done') = (${t.completedAt} is not null)`),
    check(
      'project_tasks_anchor_check',
      sql`(${t.anchorX} is null) = (${t.anchorY} is null)
        and (${t.anchorX} is null or (${t.mediaId} is not null
          and ${t.anchorX} between 0 and 1 and ${t.anchorY} between 0 and 1))`,
    ),
  ],
);

export type ChecklistTemplate = typeof checklistTemplates.$inferSelect;
export type ChecklistRun = typeof checklistRuns.$inferSelect;
export type ProjectTask = typeof projectTasks.$inferSelect;
