import { z } from 'zod';
import {
  CHECKLIST_FIELD_TYPES,
  CHECKLIST_RUN_STATUSES,
  MAX_CHECKLIST_FIELDS,
  MAX_CHECKLIST_OPTIONS,
  MAX_EVIDENCE_PHOTOS,
} from '@fsm/domain';
import { VersionOnlySchema } from './projects.js';
import { defineRoute } from './route.js';

const Instant = z.iso.datetime({ offset: true });
const Ref = z.object({ id: z.uuid(), name: z.string() });
const Version = z.int().min(1);
const Reason = z.string().trim().min(1, 'Give a reason').max(500);

// ---- Templates (VIS-016) ----------------------------------------------------------------------

export const ChecklistFieldSchema = z
  .object({
    key: z
      .string()
      .regex(
        /^[a-z][a-z0-9_]{0,39}$/,
        'Use lowercase letters, digits or _, starting with a letter',
      ),
    type: z.enum(CHECKLIST_FIELD_TYPES),
    label: z.string().trim().min(1, 'Give the field a label').max(200),
    help: z.string().trim().max(500).default(''),
    required: z.boolean().default(false),
    options: z.array(z.string().trim().min(1).max(100)).max(MAX_CHECKLIST_OPTIONS).default([]),
    minPhotos: z.int().min(1).max(MAX_EVIDENCE_PHOTOS).default(1),
  })
  .meta({ id: 'ChecklistField' });

const Fields = z.array(ChecklistFieldSchema).max(MAX_CHECKLIST_FIELDS);

export const ChecklistTemplateSummarySchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    description: z.string(),
    /** Newest published version, or null while only a draft exists. */
    publishedVersion: z.int().nullable(),
    /** The draft differs from the newest published version. */
    hasUnpublishedChanges: z.boolean(),
    fieldCount: z.int(),
    archivedAt: Instant.nullable(),
    updatedAt: Instant,
    version: z.int(),
  })
  .meta({ id: 'ChecklistTemplateSummary' });

export const ChecklistTemplateSchema = ChecklistTemplateSummarySchema.extend({
  fields: z.array(ChecklistFieldSchema),
  versions: z.array(
    z.object({ id: z.uuid(), number: z.int(), publishedAt: Instant, publishedBy: Ref.nullable() }),
  ),
}).meta({ id: 'ChecklistTemplate' });

export const ChecklistTemplateListQuerySchema = z.object({
  archived: z.stringbool().default(false),
  /** Only templates with a published version (to start runs from). */
  published: z.stringbool().optional(),
});

export const CreateChecklistTemplateSchema = z
  .object({
    name: z.string().trim().min(1, 'Give the checklist a name').max(120),
    description: z.string().trim().max(1000).default(''),
    fields: Fields.default([]),
  })
  .meta({ id: 'CreateChecklistTemplate' });

export const UpdateChecklistTemplateSchema = z
  .object({
    name: z.string().trim().min(1, 'Give the checklist a name').max(120).optional(),
    description: z.string().trim().max(1000).optional(),
    /** The complete draft; replaces it. Published versions are unaffected. */
    fields: Fields.optional(),
    version: Version,
  })
  .meta({ id: 'UpdateChecklistTemplate' });

// ---- Runs --------------------------------------------------------------------------------------

/** An answer value: yes/no, number, text, date, one choice or several. */
export const ChecklistValueSchema = z
  .union([
    z.boolean(),
    z.number(),
    z.string().max(5000),
    z.array(z.string().max(100)).max(MAX_CHECKLIST_OPTIONS),
  ])
  .nullable();

export const ChecklistResponseSchema = z
  .object({
    fieldKey: z.string(),
    value: ChecklistValueSchema,
    mediaIds: z.array(z.uuid()),
    exceptionReason: z.string().nullable(),
    exceptionBy: Ref.nullable(),
    answeredBy: Ref.nullable(),
    answeredAt: Instant,
    version: z.int(),
  })
  .meta({ id: 'ChecklistResponse' });

export const ChecklistRunSchema = z
  .object({
    id: z.uuid(),
    jobId: z.uuid(),
    visitId: z.uuid().nullable(),
    projectId: z.uuid(),
    template: z.object({
      id: z.uuid(),
      versionId: z.uuid(),
      number: z.int(),
      name: z.string(),
    }),
    /** The fields of the template version the run was started from. */
    fields: z.array(ChecklistFieldSchema),
    /** Required runs block completing their visit and the job (JOB-005). */
    required: z.boolean(),
    status: z.enum(CHECKLIST_RUN_STATUSES),
    responses: z.array(ChecklistResponseSchema),
    progress: z.object({ done: z.int(), total: z.int() }),
    /** Labels of required fields still unanswered and without an exception. */
    missing: z.array(z.string()),
    submittedAt: Instant.nullable(),
    submittedBy: Ref.nullable(),
    cancelledAt: Instant.nullable(),
    cancelReason: z.string().nullable(),
    createdAt: Instant,
    version: z.int(),
  })
  .meta({ id: 'ChecklistRun' });

export const StartChecklistSchema = z
  .object({
    templateId: z.uuid(),
    /** For one visit; null for the job as a whole. */
    visitId: z.uuid().nullable().default(null),
    required: z.boolean().default(true),
  })
  .meta({ id: 'StartChecklist' });

export const ChecklistAnswerSchema = z
  .object({
    fieldKey: z.string().min(1).max(40),
    value: ChecklistValueSchema.default(null),
    /** Photo evidence; media of the job's project. */
    mediaIds: z.array(z.uuid()).max(MAX_EVIDENCE_PHOTOS).default([]),
  })
  .meta({ id: 'ChecklistAnswer' });

export const ChecklistExceptionSchema = z
  .object({ fieldKey: z.string().min(1).max(40), reason: Reason })
  .meta({ id: 'ChecklistException' });

export const ChecklistReasonSchema = z
  .object({ reason: Reason, version: Version })
  .meta({ id: 'ChecklistReason' });

// ---- Signatures (TEC-005) ----------------------------------------------------------------------

export const SIGNER_ROLES = ['customer', 'site_contact', 'other'] as const;

export const SignatureSchema = z
  .object({
    id: z.uuid(),
    jobId: z.uuid(),
    visitId: z.uuid().nullable(),
    signerName: z.string(),
    signerRole: z.enum(SIGNER_ROLES),
    purpose: z.string(),
    statement: z.string(),
    /** `data:image/png;base64,…` */
    image: z.string(),
    imageSha256: z.string(),
    signedAt: Instant,
    capturedBy: Ref.nullable(),
    createdAt: Instant,
  })
  .meta({ id: 'Signature' });

export const SignatureInputFields = {
  signerName: z.string().trim().min(1, 'Enter the signer’s name').max(120),
  signerRole: z.enum(SIGNER_ROLES),
  purpose: z.string().trim().min(1, 'Say what the signature is for').max(200),
  /** The words shown to the signer above the signature box. */
  statement: z.string().trim().max(2000).default(''),
  /** PNG as base64 (no data: prefix), at most about 300 KB decoded. */
  imagePng: z
    .string()
    .max(400_000)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Send the PNG as base64'),
};

// ---- Completion (JOB-005) ----------------------------------------------------------------------

export const CompletionBlockerSchema = z
  .object({
    kind: z.enum(['checklist', 'signature', 'visits_open']),
    message: z.string(),
    overridable: z.boolean(),
    runId: z.uuid().nullable(),
  })
  .meta({ id: 'CompletionBlocker' });

export const CompletionStatusSchema = z
  .object({
    blockers: z.array(CompletionBlockerSchema),
    canComplete: z.boolean(),
    /** The caller may complete with a reason despite the overridable blockers. */
    canOverride: z.boolean(),
  })
  .meta({ id: 'CompletionStatus' });

export const CompleteJobSchema = z
  .object({
    version: Version,
    /** Completes despite missing requirements; needs `job.complete_override` (audited). */
    override: z.object({ reason: Reason }).optional(),
  })
  .meta({ id: 'CompleteJob' });

export type ChecklistFieldInput = z.output<typeof ChecklistFieldSchema>;
export type ChecklistTemplateSummary = z.infer<typeof ChecklistTemplateSummarySchema>;
export type ChecklistTemplate = z.infer<typeof ChecklistTemplateSchema>;
export type ChecklistTemplateListQuery = z.output<typeof ChecklistTemplateListQuerySchema>;
export type CreateChecklistTemplateInput = z.output<typeof CreateChecklistTemplateSchema>;
export type UpdateChecklistTemplateInput = z.output<typeof UpdateChecklistTemplateSchema>;
export type ChecklistRun = z.infer<typeof ChecklistRunSchema>;
export type ChecklistResponse = z.infer<typeof ChecklistResponseSchema>;
export type StartChecklistInput = z.output<typeof StartChecklistSchema>;
export type ChecklistAnswerInput = z.output<typeof ChecklistAnswerSchema>;
export type ChecklistExceptionInput = z.output<typeof ChecklistExceptionSchema>;
export type ChecklistReasonInput = z.output<typeof ChecklistReasonSchema>;
export type Signature = z.infer<typeof SignatureSchema>;
export type CompletionBlocker = z.infer<typeof CompletionBlockerSchema>;
export type CompletionStatus = z.infer<typeof CompletionStatusSchema>;
export type CompleteJobInput = z.output<typeof CompleteJobSchema>;

const templateParams = z.object({ templateId: z.uuid() });
const runParams = z.object({ runId: z.uuid() });
const jobParams = z.object({ jobId: z.uuid() });
const templateRead = {
  kind: 'organization',
  anyPermission: ['checklist.template.manage', 'job.update'],
} as const;
const templateManage = { kind: 'organization', permission: 'checklist.template.manage' } as const;
const jobRead = { kind: 'organization', anyPermission: ['job.read', 'job.read_assigned'] } as const;
const runAnswer = {
  kind: 'organization',
  anyPermission: ['job.update', 'job.execute_assigned'],
} as const;
const jobUpdate = { kind: 'organization', permission: 'job.update' } as const;

export const checklistRoutes = {
  listTemplates: defineRoute({
    operationId: 'listChecklistTemplates',
    method: 'get',
    path: '/checklist-templates',
    summary: 'Checklist templates, by name',
    tags: ['Checklists'],
    access: templateRead,
    request: { query: ChecklistTemplateListQuerySchema },
    responses: { 200: z.object({ data: z.array(ChecklistTemplateSummarySchema) }) },
  }),
  createTemplate: defineRoute({
    operationId: 'createChecklistTemplate',
    method: 'post',
    path: '/checklist-templates',
    summary: 'Create a checklist template as a draft (VIS-016)',
    tags: ['Checklists'],
    access: templateManage,
    request: { body: CreateChecklistTemplateSchema },
    responses: { 201: ChecklistTemplateSchema },
  }),
  getTemplate: defineRoute({
    operationId: 'getChecklistTemplate',
    method: 'get',
    path: '/checklist-templates/{templateId}',
    summary: 'A checklist template with its draft and published versions',
    tags: ['Checklists'],
    access: templateRead,
    request: { params: templateParams },
    responses: { 200: ChecklistTemplateSchema },
    errors: [404],
  }),
  updateTemplate: defineRoute({
    operationId: 'updateChecklistTemplate',
    method: 'patch',
    path: '/checklist-templates/{templateId}',
    summary: 'Edit the draft; runs keep the version they started from',
    tags: ['Checklists'],
    access: templateManage,
    request: { params: templateParams, body: UpdateChecklistTemplateSchema },
    responses: { 200: ChecklistTemplateSchema },
    errors: [404, 409],
  }),
  publishTemplate: defineRoute({
    operationId: 'publishChecklistTemplate',
    method: 'post',
    path: '/checklist-templates/{templateId}/publish',
    summary: 'Publish the draft as a new immutable version',
    tags: ['Checklists'],
    access: templateManage,
    request: { params: templateParams, body: VersionOnlySchema },
    responses: { 200: ChecklistTemplateSchema },
    errors: [404, 409],
  }),
  archiveTemplate: defineRoute({
    operationId: 'archiveChecklistTemplate',
    method: 'post',
    path: '/checklist-templates/{templateId}/archive',
    summary: 'Hide a template from new runs; existing runs are unaffected',
    tags: ['Checklists'],
    access: templateManage,
    request: { params: templateParams, body: VersionOnlySchema },
    responses: { 200: ChecklistTemplateSchema },
    errors: [404, 409],
  }),
  restoreTemplate: defineRoute({
    operationId: 'restoreChecklistTemplate',
    method: 'post',
    path: '/checklist-templates/{templateId}/restore',
    summary: 'Restore an archived template',
    tags: ['Checklists'],
    access: templateManage,
    request: { params: templateParams, body: VersionOnlySchema },
    responses: { 200: ChecklistTemplateSchema },
    errors: [404, 409],
  }),
  listRuns: defineRoute({
    operationId: 'listJobChecklists',
    method: 'get',
    path: '/jobs/{jobId}/checklists',
    summary: 'Checklists on a job with their answers and what is still required (JOB-004)',
    tags: ['Checklists'],
    access: jobRead,
    request: { params: jobParams },
    responses: { 200: z.object({ data: z.array(ChecklistRunSchema) }) },
    errors: [404],
  }),
  startRun: defineRoute({
    operationId: 'startJobChecklist',
    method: 'post',
    path: '/jobs/{jobId}/checklists',
    summary: 'Add a checklist from the newest published template version',
    tags: ['Checklists'],
    access: jobUpdate,
    request: { params: jobParams, body: StartChecklistSchema },
    responses: { 201: ChecklistRunSchema },
    errors: [404, 409],
  }),
  answer: defineRoute({
    operationId: 'answerChecklist',
    method: 'post',
    path: '/checklist-runs/{runId}/responses',
    summary: 'Answer one field or attach its photo evidence; audited',
    tags: ['Checklists'],
    access: runAnswer,
    request: { params: runParams, body: ChecklistAnswerSchema },
    responses: { 200: ChecklistRunSchema },
    errors: [404, 409],
  }),
  exception: defineRoute({
    operationId: 'recordChecklistException',
    method: 'post',
    path: '/checklist-runs/{runId}/exceptions',
    summary: 'Accept a required field as not done, with a reason (audited exception)',
    tags: ['Checklists'],
    access: { kind: 'organization', permission: 'job.complete_override' },
    request: { params: runParams, body: ChecklistExceptionSchema },
    responses: { 200: ChecklistRunSchema },
    errors: [404, 409],
  }),
  submit: defineRoute({
    operationId: 'submitChecklist',
    method: 'post',
    path: '/checklist-runs/{runId}/submit',
    summary: 'Submit when every required field is answered or excepted',
    tags: ['Checklists'],
    access: runAnswer,
    request: { params: runParams, body: VersionOnlySchema },
    responses: { 200: ChecklistRunSchema },
    errors: [404, 409],
  }),
  reopen: defineRoute({
    operationId: 'reopenChecklist',
    method: 'post',
    path: '/checklist-runs/{runId}/reopen',
    summary: 'Reopen a submitted checklist for corrections, with a reason',
    tags: ['Checklists'],
    access: jobUpdate,
    request: { params: runParams, body: ChecklistReasonSchema },
    responses: { 200: ChecklistRunSchema },
    errors: [404, 409],
  }),
  cancel: defineRoute({
    operationId: 'cancelChecklist',
    method: 'post',
    path: '/checklist-runs/{runId}/cancel',
    summary: 'Cancel a checklist that is not needed, with a reason',
    tags: ['Checklists'],
    access: jobUpdate,
    request: { params: runParams, body: ChecklistReasonSchema },
    responses: { 200: ChecklistRunSchema },
    errors: [404, 409],
  }),
  pdf: defineRoute({
    operationId: 'getChecklistPdf',
    method: 'get',
    path: '/checklist-runs/{runId}/pdf',
    summary:
      'PDF of a checklist with its answers, evidence photos, signatures and job and project (VIS-017)',
    tags: ['Checklists'],
    access: jobRead,
    request: { params: runParams },
    produces: 'application/pdf',
    responses: { 200: z.string().meta({ format: 'binary' }) },
    errors: [404],
  }),
  signatures: defineRoute({
    operationId: 'listJobSignatures',
    method: 'get',
    path: '/jobs/{jobId}/signatures',
    summary: 'Signatures captured on a job (TEC-005)',
    tags: ['Checklists'],
    access: jobRead,
    request: { params: jobParams },
    responses: { 200: z.object({ data: z.array(SignatureSchema) }) },
    errors: [404],
  }),
  completion: defineRoute({
    operationId: 'getJobCompletion',
    method: 'get',
    path: '/jobs/{jobId}/completion',
    summary: 'What still blocks completing a job (JOB-005)',
    tags: ['Jobs'],
    access: jobRead,
    request: { params: jobParams },
    responses: { 200: CompletionStatusSchema },
    errors: [404],
  }),
  complete: defineRoute({
    operationId: 'completeJob',
    method: 'post',
    path: '/jobs/{jobId}/complete',
    summary:
      'Complete a job when its requirements are met, or override with a reason (JOB-005, audited)',
    tags: ['Jobs'],
    access: { kind: 'organization', anyPermission: ['job.complete', 'job.complete_override'] },
    request: { params: jobParams, body: CompleteJobSchema },
    responses: { 200: z.object({ id: z.uuid(), status: z.string(), version: z.int() }) },
    errors: [404, 409],
  }),
} as const;
