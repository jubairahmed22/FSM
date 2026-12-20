import { z } from 'zod';
import {
  ASSIGNMENT_STATUSES,
  JOB_ACTIONS,
  JOB_PRIORITIES,
  JOB_STATUSES,
  RECURRENCE_FREQUENCIES,
  TIME_ENTRY_KINDS,
  VISIT_STATUSES,
} from '@fsm/domain';
import { TaxRateSchema } from './catalog.js';
import { DocumentLineInputSchema, DocumentLineSchema, QuoteTotalsSchema } from './quotes.js';
import { CustomFieldInputSchema, CustomFieldValuesSchema } from './custom-fields.js';
import { defineRoute } from './route.js';
import { SetJobCustomStatusSchema } from './job-statuses.js';
import { ConflictOverrideSchema, ScheduleConflictSchema } from './scheduling.js';

const Instant = z.iso.datetime({ offset: true });
const Ref = z.object({ id: z.uuid(), name: z.string() });
const timeZones = new Set(Intl.supportedValuesOf('timeZone'));
const TimeZone = z.string().refine((v) => timeZones.has(v), 'Unknown IANA time zone');

const Lines = z.array(DocumentLineInputSchema).max(200, 'A job can have up to 200 lines');

const EditableFields = {
  serviceLocationId: z.uuid(),
  title: z.string().trim().min(1, 'Give the job a title').max(200),
  description: z.string().trim().max(10000),
  priority: z.enum(JOB_PRIORITIES),
  expectedDurationMinutes: z.int().min(1).max(525600).nullable(),
  /** Internal; shown to customers only when `instructionsShareable` (JOB-002). */
  instructions: z.string().trim().max(10000),
  instructionsShareable: z.boolean(),
  /** Completing the job needs a customer signature (JOB-005, TEC-005). */
  signatureRequired: z.boolean(),
  /** Skills the work needs, matched against team members' skills by suggestions (SCH-007). */
  requiredSkills: z
    .array(z.string().trim().min(1).max(40))
    .max(10, 'Up to 10 skills')
    .transform((skills) =>
      skills.filter((s, i) => skills.findIndex((t) => t.toLowerCase() === s.toLowerCase()) === i),
    ),
  taxRate: TaxRateSchema,
  terms: z.string().trim().max(10000),
  /** The complete, ordered list of lines; it replaces the current lines. */
  lines: Lines,
};

export const CreateJobSchema = z
  .object({
    customerId: z.uuid(),
    /** Creating a job from a request needs `request.convert` and converts the request (REQ-003). */
    requestId: z.uuid().nullable().default(null),
    /** Save as a draft instead of ready to schedule. */
    draft: z.boolean().default(false),
    ...EditableFields,
    description: EditableFields.description.default(''),
    priority: EditableFields.priority.default('normal'),
    expectedDurationMinutes: EditableFields.expectedDurationMinutes.default(null),
    instructions: EditableFields.instructions.default(''),
    instructionsShareable: EditableFields.instructionsShareable.default(false),
    signatureRequired: EditableFields.signatureRequired.default(false),
    requiredSkills: EditableFields.requiredSkills.default([]),
    /** Defaults to the organization's tax rate. */
    taxRate: EditableFields.taxRate.optional(),
    terms: EditableFields.terms.default(''),
    lines: Lines.default([]),
    /** CRM-006: custom field values by field id; required fields must be filled in. */
    customFields: CustomFieldInputSchema.default({}),
  })
  .meta({ id: 'CreateJob' });

/** Open jobs only (not completed or cancelled). */
export const UpdateJobSchema = z
  .object(EditableFields)
  .partial()
  .extend({
    version: z.int().min(1),
    /** CRM-006: only the fields sent change; `null` clears one. */
    customFields: CustomFieldInputSchema.optional(),
  })
  .meta({ id: 'UpdateJob' });

export const JobActionSchema = z
  .object({
    action: z.enum(JOB_ACTIONS),
    /** Required to hold or cancel. */
    reason: z.string().trim().min(1).max(1000).optional(),
    version: z.int().min(1),
  })
  .meta({ id: 'JobAction' });

export const ConvertQuoteSchema = z
  .object({
    version: z.int().min(1),
    /**
     * QUO-007: required when the organization asks for deposits before work and this quote's
     * deposit is not recorded yet; kept in the audit log.
     */
    depositOverrideReason: z.string().trim().min(1).max(1000).optional(),
  })
  .meta({ id: 'ConvertQuote' });

const VisitWindow = {
  /** Both or neither: a visit without a window is unscheduled. */
  startAt: Instant.nullable(),
  endAt: Instant.nullable(),
  /** The IANA zone the visit is booked in; defaults to the organization's. */
  timezone: TimeZone,
  instructions: z.string().trim().max(5000),
};

export const CreateVisitSchema = z
  .object({
    ...VisitWindow,
    startAt: VisitWindow.startAt.default(null),
    endAt: VisitWindow.endAt.default(null),
    timezone: VisitWindow.timezone.optional(),
    instructions: VisitWindow.instructions.default(''),
    assigneeIds: z.array(z.uuid()).max(20).default([]),
    /** Books over conflicts deliberately (SCH-003); otherwise a conflict is a 409. */
    override: ConflictOverrideSchema.optional(),
  })
  .meta({ id: 'CreateVisit' });

/** Setting a window schedules or reschedules; clearing it unschedules. */
export const UpdateVisitSchema = z
  .object(VisitWindow)
  .partial()
  .extend({ version: z.int().min(1), override: ConflictOverrideSchema.optional() })
  .meta({ id: 'UpdateVisit' });

export const CancelVisitSchema = z
  .object({
    reason: z.string().trim().min(1, 'Give a reason').max(1000),
    version: z.int().min(1),
  })
  .meta({ id: 'CancelVisit' });

export const AssignSchema = z
  .object({ userId: z.uuid(), override: ConflictOverrideSchema.optional() })
  .meta({ id: 'Assign' });

export type AssignInput = z.output<typeof AssignSchema>;

export const TimeEntrySchema = z
  .object({
    id: z.uuid(),
    user: z.object({ id: z.uuid(), name: z.string() }),
    kind: z.enum(TIME_ENTRY_KINDS),
    startedAt: Instant,
    /** Null while the clock is running. */
    endedAt: Instant.nullable(),
    source: z.enum(['field', 'office']),
    /** Corrected after the fact; the change is in the audit log. */
    edited: z.boolean(),
    version: z.int(),
  })
  .meta({ id: 'TimeEntry' });

export const UpdateTimeEntrySchema = z
  .object({
    startedAt: Instant,
    endedAt: Instant.nullable(),
    reason: z.string().trim().min(1, 'Give a reason').max(500),
    version: z.int().min(1),
  })
  .meta({ id: 'UpdateTimeEntry' });

const LocalDate = z.iso.date();
const LocalTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');

/** Recurring visits (SCH-008): a local wall-clock time repeated in the series' zone. */
export const CreateVisitSeriesSchema = z
  .object({
    frequency: z.enum(RECURRENCE_FREQUENCIES),
    interval: z.int().min(1).max(52).default(1),
    /** ISO weekdays (1 = Monday) for weekly series; empty means the start date's weekday. */
    weekdays: z.array(z.int().min(1).max(7)).max(7).default([]),
    startDate: LocalDate,
    startTime: LocalTime,
    durationMinutes: z.int().min(5).max(1440),
    timezone: TimeZone.optional(),
    end: z.discriminatedUnion('type', [
      z.object({ type: z.literal('count'), count: z.int().min(1).max(200) }),
      z.object({ type: z.literal('until'), until: LocalDate }),
    ]),
    instructions: z.string().trim().max(5000).default(''),
    assigneeIds: z.array(z.uuid()).max(20).default([]),
    override: ConflictOverrideSchema.optional(),
  })
  .meta({ id: 'CreateVisitSeries' });

/** Applies to the series' visits still to come that were not edited on their own. */
export const UpdateVisitSeriesSchema = z
  .object({
    startTime: LocalTime.optional(),
    durationMinutes: z.int().min(5).max(1440).optional(),
    instructions: z.string().trim().max(5000).optional(),
    version: z.int().min(1),
    override: ConflictOverrideSchema.optional(),
  })
  .meta({ id: 'UpdateVisitSeries' });

export const EndVisitSeriesSchema = z
  .object({
    reason: z.string().trim().min(1, 'Give a reason').max(1000),
    version: z.int().min(1),
  })
  .meta({ id: 'EndVisitSeries' });

export const VisitSeriesSchema = z
  .object({
    id: z.uuid(),
    frequency: z.enum(RECURRENCE_FREQUENCIES),
    interval: z.int(),
    weekdays: z.array(z.int()),
    startDate: LocalDate,
    startTime: z.string(),
    durationMinutes: z.int(),
    timezone: z.string(),
    end: z.discriminatedUnion('type', [
      z.object({ type: z.literal('count'), count: z.int() }),
      z.object({ type: z.literal('until'), until: LocalDate }),
    ]),
    instructions: z.string(),
    /** e.g. "Every 2 weeks on Mon, Thu · 6 visits". */
    description: z.string(),
    endedAt: Instant.nullable(),
    /** Visits still to come that series-wide changes apply to. */
    upcoming: z.int(),
    version: z.int(),
  })
  .meta({ id: 'VisitSeries' });

export const VisitSchema = z
  .object({
    id: z.uuid(),
    status: z.enum(VISIT_STATUSES),
    startAt: Instant.nullable(),
    endAt: Instant.nullable(),
    timezone: z.string(),
    instructions: z.string(),
    cancelReason: z.string().nullable(),
    assignments: z.array(
      z.object({ userId: z.uuid(), name: z.string(), status: z.enum(ASSIGNMENT_STATUSES) }),
    ),
    /** Travel and on-site time recorded against the visit (TEC-004). */
    timeEntries: z.array(TimeEntrySchema),
    /** The recurring series that generated the visit (SCH-008). */
    series: z.object({ id: z.uuid(), occurrenceDate: LocalDate, detached: z.boolean() }).nullable(),
    version: z.int(),
  })
  .meta({ id: 'Visit' });

/** SCH-007: advisory only; the dispatcher assigns. Ranked by the rules in `reasons`. */
export const TechnicianSuggestionSchema = z
  .object({
    userId: z.uuid(),
    name: z.string(),
    jobTitle: z.string(),
    available: z.boolean(),
    matchedSkills: z.array(z.string()),
    missingSkills: z.array(z.string()),
    bookedMinutes: z.int(),
    /** Straight-line distance from their previous visit that day; null when unknown. */
    distanceKm: z.number().nullable(),
    reasons: z.array(z.string()),
    conflicts: z.array(ScheduleConflictSchema),
  })
  .meta({ id: 'TechnicianSuggestion' });

export const VisitSuggestionsSchema = z
  .object({
    visitId: z.uuid(),
    requiredSkills: z.array(z.string()),
    /** Who is ranked first and why, in plain words. */
    rules: z.array(z.string()),
    suggestions: z.array(TechnicianSuggestionSchema),
  })
  .meta({ id: 'VisitSuggestions' });

export const JobSummarySchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    title: z.string(),
    status: z.enum(JOB_STATUSES),
    /** CFG-002: the organization's own stage within `status`, if set. */
    customStatus: z.object({ id: z.uuid(), name: z.string(), archived: z.boolean() }).nullable(),
    priority: z.enum(JOB_PRIORITIES),
    /** With the main contact details, so staff can call or email from the job. */
    customer: z.object({
      id: z.uuid(),
      name: z.string(),
      email: z.string().nullable(),
      phone: z.string().nullable(),
    }),
    serviceLocation: z.object({ id: z.uuid(), label: z.string() }),
    request: z.object({ id: z.uuid(), number: z.string() }).nullable(),
    quote: z.object({ id: z.uuid(), number: z.string(), revision: z.int() }).nullable(),
    /** The earliest booked visit still to come, if any. */
    nextVisit: z.object({ startAt: Instant, endAt: Instant, timezone: z.string() }).nullable(),
    currency: z.string(),
    total: z.string(),
    createdAt: Instant,
    statusChangedAt: Instant,
  })
  .meta({ id: 'JobSummary' });

export const JobSchema = JobSummarySchema.extend({
  description: z.string(),
  expectedDurationMinutes: z.int().nullable(),
  instructions: z.string(),
  instructionsShareable: z.boolean(),
  signatureRequired: z.boolean(),
  requiredSkills: z.array(z.string()),
  /** Why the job is on hold or cancelled. */
  statusReason: z.string().nullable(),
  taxRate: z.string(),
  terms: z.string(),
  totals: QuoteTotalsSchema,
  lines: z.array(DocumentLineSchema),
  visits: z.array(VisitSchema),
  visitSeries: z.array(VisitSeriesSchema),
  createdBy: Ref.nullable(),
  /** The job's primary Work Project (PRD v1.1 C.1). */
  project: z.object({ id: z.uuid(), mediaCount: z.int() }).nullable(),
  /** CRM-006: stored values by field id, including those of archived fields. */
  customFields: CustomFieldValuesSchema,
  version: z.int(),
  updatedAt: Instant,
}).meta({ id: 'Job' });

export const JobListQuerySchema = z.object({
  q: z.string().trim().max(100).optional().describe('Matches number, title or customer name'),
  status: z
    .enum(['open', 'all', ...JOB_STATUSES])
    .default('open')
    .describe('`open` is every status except completed and cancelled'),
  customerId: z.uuid().optional(),
  requestId: z.uuid().optional(),
  quoteId: z.uuid().optional(),
  customStatusId: z.uuid().optional().describe('Jobs showing this custom status (CFG-002)'),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(100).optional().describe('The `nextCursor` of the previous page'),
});

export const AssigneeSchema = z
  .object({ userId: z.uuid(), name: z.string(), role: z.string() })
  .meta({ id: 'Assignee' });

export type CreateJobInput = z.output<typeof CreateJobSchema>;
export type UpdateJobInput = z.output<typeof UpdateJobSchema>;
export type JobActionInput = z.output<typeof JobActionSchema>;
export type ConvertQuoteInput = z.output<typeof ConvertQuoteSchema>;
export type CreateVisitInput = z.output<typeof CreateVisitSchema>;
export type UpdateVisitInput = z.output<typeof UpdateVisitSchema>;
export type CancelVisitInput = z.output<typeof CancelVisitSchema>;
export type CreateVisitSeriesInput = z.output<typeof CreateVisitSeriesSchema>;
export type UpdateVisitSeriesInput = z.output<typeof UpdateVisitSeriesSchema>;
export type EndVisitSeriesInput = z.output<typeof EndVisitSeriesSchema>;
export type VisitSeries = z.infer<typeof VisitSeriesSchema>;
export type VisitSuggestions = z.infer<typeof VisitSuggestionsSchema>;
export type TechnicianSuggestion = z.infer<typeof TechnicianSuggestionSchema>;
export type JobListQuery = z.output<typeof JobListQuerySchema>;
export type Job = z.infer<typeof JobSchema>;
export type JobSummary = z.infer<typeof JobSummarySchema>;
export type Visit = z.infer<typeof VisitSchema>;
export type TimeEntryDto = z.infer<typeof TimeEntrySchema>;
export type UpdateTimeEntryInput = z.output<typeof UpdateTimeEntrySchema>;
export type Assignee = z.infer<typeof AssigneeSchema>;

const read = {
  kind: 'organization',
  anyPermission: ['job.read', 'job.read_assigned'],
} as const;
const params = z.object({ jobId: z.uuid() });
const visitParams = z.object({ visitId: z.uuid() });
const seriesParams = z.object({ seriesId: z.uuid() });

export const jobRoutes = {
  list: defineRoute({
    operationId: 'listJobs',
    method: 'get',
    path: '/jobs',
    summary: 'Jobs, newest first; with only `job.read_assigned`, just jobs assigned to the caller',
    tags: ['Jobs'],
    access: read,
    request: { query: JobListQuerySchema },
    responses: {
      200: z.object({ data: z.array(JobSummarySchema), nextCursor: z.string().nullable() }),
    },
  }),
  create: defineRoute({
    operationId: 'createJob',
    method: 'post',
    path: '/jobs',
    summary:
      'Create a job directly (JOB-001); from a request needs `request.convert` and converts it (REQ-003)',
    tags: ['Jobs'],
    access: { kind: 'organization', permission: 'job.create' },
    request: { body: CreateJobSchema },
    responses: { 201: JobSchema },
    errors: [409],
  }),
  get: defineRoute({
    operationId: 'getJob',
    method: 'get',
    path: '/jobs/{jobId}',
    summary: 'A job with its lines, visits and technicians',
    tags: ['Jobs'],
    access: read,
    request: { params },
    responses: { 200: JobSchema },
    errors: [404],
  }),
  update: defineRoute({
    operationId: 'updateJob',
    method: 'patch',
    path: '/jobs/{jobId}',
    summary: 'Edit an open job and replace its lines; totals are recalculated (JOB-002)',
    tags: ['Jobs'],
    access: { kind: 'organization', permission: 'job.update' },
    request: { params, body: UpdateJobSchema },
    responses: { 200: JobSchema },
    errors: [404, 409],
  }),
  action: defineRoute({
    operationId: 'changeJobStatus',
    method: 'post',
    path: '/jobs/{jobId}/status',
    summary: 'Mark ready, hold, resume or cancel a job (PRD 7.3); cancelling cancels open visits',
    tags: ['Jobs'],
    access: { kind: 'organization', permission: 'job.update' },
    request: { params, body: JobActionSchema },
    responses: { 200: JobSchema },
    errors: [404, 409],
  }),
  setCustomStatus: defineRoute({
    operationId: 'setJobCustomStatus',
    method: 'put',
    path: '/jobs/{jobId}/custom-status',
    summary:
      'Show one of the organization’s custom statuses on a job, or clear it; the job status itself does not change (CFG-002)',
    tags: ['Jobs'],
    access: { kind: 'organization', permission: 'job.update' },
    request: { params, body: SetJobCustomStatusSchema },
    responses: { 200: JobSchema },
    errors: [404, 409],
  }),
  convertQuote: defineRoute({
    operationId: 'convertQuoteToJob',
    method: 'post',
    path: '/quotes/{quoteId}/convert-to-job',
    summary:
      'Create a job from an approved quote, copying the approved revision’s lines and terms; a quote converts once (QUO-005)',
    tags: ['Jobs', 'Quotes'],
    access: { kind: 'organization', permission: 'job.create' },
    request: { params: z.object({ quoteId: z.uuid() }), body: ConvertQuoteSchema },
    responses: { 201: JobSchema },
    errors: [404, 409],
  }),
  createVisit: defineRoute({
    operationId: 'createVisit',
    method: 'post',
    path: '/jobs/{jobId}/visits',
    summary:
      'Add a visit, scheduled or not, optionally with technicians (JOB-003); conflicts are a 409 `schedule_conflict` unless overridden',
    tags: ['Jobs'],
    access: { kind: 'organization', permission: 'schedule.manage' },
    request: { params, body: CreateVisitSchema },
    responses: { 201: JobSchema },
    errors: [404, 409],
  }),
  updateVisit: defineRoute({
    operationId: 'updateVisit',
    method: 'patch',
    path: '/visits/{visitId}',
    summary:
      'Schedule, reschedule or unschedule a visit, or change its instructions; conflicts are a 409 `schedule_conflict` unless overridden',
    tags: ['Jobs'],
    access: { kind: 'organization', permission: 'schedule.manage' },
    request: { params: visitParams, body: UpdateVisitSchema },
    responses: { 200: JobSchema },
    errors: [404, 409],
  }),
  cancelVisit: defineRoute({
    operationId: 'cancelVisit',
    method: 'post',
    path: '/visits/{visitId}/cancel',
    summary: 'Cancel a visit with a reason; it stays in history',
    tags: ['Jobs'],
    access: { kind: 'organization', permission: 'schedule.manage' },
    request: { params: visitParams, body: CancelVisitSchema },
    responses: { 200: JobSchema },
    errors: [404, 409],
  }),
  createVisitSeries: defineRoute({
    operationId: 'createVisitSeries',
    method: 'post',
    path: '/jobs/{jobId}/visit-series',
    summary:
      'Book recurring visits (SCH-008): generates one visit per occurrence at the local time in the series’ zone; conflicts are a 409 `schedule_conflict` unless overridden',
    tags: ['Jobs'],
    access: { kind: 'organization', permission: 'schedule.manage' },
    request: { params, body: CreateVisitSeriesSchema },
    responses: { 201: JobSchema },
    errors: [404, 409],
  }),
  updateVisitSeries: defineRoute({
    operationId: 'updateVisitSeries',
    method: 'patch',
    path: '/visit-series/{seriesId}',
    summary:
      'Change the time, length or instructions of a series’ visits still to come; visits edited on their own keep their changes',
    tags: ['Jobs'],
    access: { kind: 'organization', permission: 'schedule.manage' },
    request: { params: seriesParams, body: UpdateVisitSeriesSchema },
    responses: { 200: JobSchema },
    errors: [404, 409],
  }),
  endVisitSeries: defineRoute({
    operationId: 'endVisitSeries',
    method: 'post',
    path: '/visit-series/{seriesId}/end',
    summary: 'End a series: its visits still to come are cancelled with the reason; past ones stay',
    tags: ['Jobs'],
    access: { kind: 'organization', permission: 'schedule.manage' },
    request: { params: seriesParams, body: EndVisitSeriesSchema },
    responses: { 200: JobSchema },
    errors: [404, 409],
  }),
  suggestTechnicians: defineRoute({
    operationId: 'suggestTechnicians',
    method: 'get',
    path: '/visits/{visitId}/suggestions',
    summary:
      'Advisory technician suggestions for a booked visit (SCH-007): ranked by availability, required skills, workload that day and distance from the previous visit, each with its reasons; nothing is assigned',
    tags: ['Jobs'],
    access: { kind: 'organization', permission: 'job.assign' },
    request: { params: visitParams },
    responses: { 200: VisitSuggestionsSchema },
    errors: [404, 409],
  }),
  assign: defineRoute({
    operationId: 'assignTechnician',
    method: 'post',
    path: '/visits/{visitId}/assignments',
    summary:
      'Assign an active team member to a visit (JOB-003); conflicts are a 409 `schedule_conflict` unless overridden',
    tags: ['Jobs'],
    access: { kind: 'organization', permission: 'job.assign' },
    request: { params: visitParams, body: AssignSchema },
    responses: { 200: JobSchema },
    errors: [404, 409],
  }),
  unassign: defineRoute({
    operationId: 'unassignTechnician',
    method: 'post',
    path: '/visits/{visitId}/assignments/{userId}/remove',
    summary: 'Remove a technician from a visit; the assignment stays in history',
    tags: ['Jobs'],
    access: { kind: 'organization', permission: 'job.assign' },
    request: { params: z.object({ visitId: z.uuid(), userId: z.uuid() }) },
    responses: { 200: JobSchema },
    errors: [404, 409],
  }),
  updateTimeEntry: defineRoute({
    operationId: 'updateTimeEntry',
    method: 'patch',
    path: '/time-entries/{timeEntryId}',
    summary: 'Correct the times of a time entry with a reason; audited (TEC-004)',
    tags: ['Jobs'],
    access: { kind: 'organization', permission: 'job.update' },
    request: { params: z.object({ timeEntryId: z.uuid() }), body: UpdateTimeEntrySchema },
    responses: { 200: TimeEntrySchema },
    errors: [404, 409],
  }),
  assignees: defineRoute({
    operationId: 'listAssignees',
    method: 'get',
    path: '/assignees',
    summary: 'Active team members who can be assigned to visits',
    tags: ['Jobs'],
    access: { kind: 'organization', permission: 'job.assign' },
    responses: { 200: z.object({ data: z.array(AssigneeSchema) }) },
  }),
} as const;
