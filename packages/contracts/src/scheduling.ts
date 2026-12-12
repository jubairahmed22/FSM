import { z } from 'zod';
import { ASSIGNMENT_STATUSES, JOB_PRIORITIES, JOB_STATUSES, VISIT_STATUSES } from '@fsm/domain';
import { defineRoute } from './route.js';
import { BusinessHoursSchema } from './settings.js';

const Instant = z.iso.datetime({ offset: true });
const timeZones = new Set(Intl.supportedValuesOf('timeZone'));
const TimeZone = z.string().refine((v) => timeZones.has(v), 'Unknown IANA time zone');
const MAX_RANGE_DAYS = 42;

export const CONFLICT_KINDS = ['overlap', 'time_off', 'block', 'outside_hours'] as const;
export const AVAILABILITY_KINDS = ['time_off', 'block'] as const;

/** One reason a person cannot work a window (SCH-003: visible and explainable). */
export const ScheduleConflictSchema = z
  .object({
    kind: z.enum(CONFLICT_KINDS),
    /** Overlaps, time off and blocks need an override; working hours only warn. */
    blocking: z.boolean(),
    startAt: Instant,
    endAt: Instant,
    /** A sentence in the organization's time zone. */
    message: z.string(),
    visitId: z.uuid().nullable(),
    blockId: z.uuid().nullable(),
  })
  .meta({ id: 'ScheduleConflict' });

export const PersonConflictsSchema = z
  .object({ userId: z.uuid(), name: z.string(), conflicts: z.array(ScheduleConflictSchema) })
  .meta({ id: 'PersonConflicts' });

/**
 * Confirms a deliberate double-booking (SCH-003). Needs `schedule.override_conflict`; the
 * reason and the conflicts it overrode are audited.
 */
export const ConflictOverrideSchema = z
  .object({ reason: z.string().trim().min(1, 'Give a reason').max(500) })
  .meta({ id: 'ConflictOverride' });

export const ConflictCheckSchema = z
  .object({
    startAt: Instant,
    endAt: Instant,
    userIds: z.array(z.uuid()).min(1).max(20),
    /** The visit being rescheduled, so it does not clash with itself. */
    visitId: z.uuid().nullable().default(null),
  })
  .meta({ id: 'ConflictCheck' });

export const ConflictCheckResultSchema = z
  .object({ people: z.array(PersonConflictsSchema), blocking: z.boolean() })
  .meta({ id: 'ConflictCheckResult' });

export const ScheduleVisitSchema = z
  .object({
    id: z.uuid(),
    status: z.enum(VISIT_STATUSES),
    startAt: Instant.nullable(),
    endAt: Instant.nullable(),
    timezone: z.string(),
    instructions: z.string(),
    job: z.object({
      id: z.uuid(),
      number: z.string(),
      title: z.string(),
      status: z.enum(JOB_STATUSES),
      priority: z.enum(JOB_PRIORITIES),
      expectedDurationMinutes: z.int().nullable(),
    }),
    customer: z.object({ id: z.uuid(), name: z.string() }),
    location: z.string(),
    /** SCH-006: the service location on a map, when its coordinates are recorded. */
    coordinates: z.object({ latitude: z.number(), longitude: z.number() }).nullable(),
    assignments: z.array(
      z.object({ userId: z.uuid(), name: z.string(), status: z.enum(ASSIGNMENT_STATUSES) }),
    ),
    version: z.int(),
  })
  .meta({ id: 'ScheduleVisit' });

export const AvailabilityBlockSchema = z
  .object({
    id: z.uuid(),
    user: z.object({ id: z.uuid(), name: z.string() }),
    kind: z.enum(AVAILABILITY_KINDS),
    title: z.string(),
    startAt: Instant,
    endAt: Instant,
    timezone: z.string(),
    cancelled: z.boolean(),
    createdBy: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    version: z.int(),
  })
  .meta({ id: 'AvailabilityBlock' });

export const SchedulePersonSchema = z
  .object({
    userId: z.uuid(),
    name: z.string(),
    jobTitle: z.string(),
    role: z.string(),
    skills: z.array(z.string()),
    /** The working week in force: personal hours, else the organization's business hours. */
    workingHours: BusinessHoursSchema,
    usesOrganizationHours: z.boolean(),
  })
  .meta({ id: 'SchedulePerson' });

const Range = {
  from: Instant,
  to: Instant,
};

function refineRange(v: { from: string; to: string }, ctx: z.RefinementCtx) {
  const span = Date.parse(v.to) - Date.parse(v.from);
  if (span <= 0) ctx.addIssue({ code: 'custom', path: ['to'], message: 'End must be after start' });
  if (span > MAX_RANGE_DAYS * 86_400_000) {
    ctx.addIssue({ code: 'custom', path: ['to'], message: `At most ${MAX_RANGE_DAYS} days` });
  }
}

export const ScheduleQuerySchema = z.object(Range).superRefine(refineRange);

export const ScheduleSchema = z
  .object({
    /** The organization's time zone; the calendar shows days in it (SCH-001). */
    timezone: z.string(),
    from: Instant,
    to: Instant,
    /** Active members who can be assigned, with their working hours. */
    people: z.array(SchedulePersonSchema),
    /** Booked visits overlapping the range, including cancelled ones for context. */
    visits: z.array(ScheduleVisitSchema),
    blocks: z.array(AvailabilityBlockSchema),
  })
  .meta({ id: 'Schedule' });

/** SCH-004: nothing is hidden because it is unscheduled or unassigned. */
export const DispatchQueueSchema = z
  .object({
    unscheduled: z.array(ScheduleVisitSchema),
    unassigned: z.array(ScheduleVisitSchema),
    overdue: z.array(ScheduleVisitSchema),
    /** Open jobs with no open visit at all. */
    jobsWithoutVisits: z.array(
      z.object({
        id: z.uuid(),
        number: z.string(),
        title: z.string(),
        status: z.enum(JOB_STATUSES),
        priority: z.enum(JOB_PRIORITIES),
        customer: z.object({ id: z.uuid(), name: z.string() }),
        expectedDurationMinutes: z.int().nullable(),
      }),
    ),
    counts: z.object({
      unscheduled: z.int(),
      unassigned: z.int(),
      overdue: z.int(),
      jobsWithoutVisits: z.int(),
    }),
  })
  .meta({ id: 'DispatchQueue' });

export const AvailabilityListQuerySchema = z
  .object({
    ...Range,
    userId: z.uuid().optional(),
    includeCancelled: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
  })
  .superRefine(refineRange);

export const CreateAvailabilityBlockSchema = z
  .object({
    userId: z.uuid(),
    kind: z.enum(AVAILABILITY_KINDS),
    title: z.string().trim().min(1, 'Give it a title').max(120),
    startAt: Instant,
    endAt: Instant,
    /** Defaults to the organization's time zone. */
    timezone: TimeZone.optional(),
  })
  .meta({ id: 'CreateAvailabilityBlock' });

export const AvailabilityBlockResultSchema = z
  .object({
    block: AvailabilityBlockSchema,
    /** Booked visits of this person that now clash; they are not moved automatically. */
    clashingVisits: z.array(ScheduleVisitSchema),
  })
  .meta({ id: 'AvailabilityBlockResult' });

export const CancelAvailabilityBlockSchema = z
  .object({ version: z.int().min(1) })
  .meta({ id: 'CancelAvailabilityBlock' });

export type ScheduleConflictDto = z.infer<typeof ScheduleConflictSchema>;
export type PersonConflicts = z.infer<typeof PersonConflictsSchema>;
export type ConflictOverrideInput = z.output<typeof ConflictOverrideSchema>;
export type ConflictCheckInput = z.output<typeof ConflictCheckSchema>;
export type ConflictCheckResult = z.infer<typeof ConflictCheckResultSchema>;
export type ScheduleVisit = z.infer<typeof ScheduleVisitSchema>;
export type AvailabilityBlockDto = z.infer<typeof AvailabilityBlockSchema>;
export type SchedulePerson = z.infer<typeof SchedulePersonSchema>;
export type ScheduleQuery = z.output<typeof ScheduleQuerySchema>;
export type Schedule = z.infer<typeof ScheduleSchema>;
export type DispatchQueue = z.infer<typeof DispatchQueueSchema>;
export type AvailabilityListQuery = z.output<typeof AvailabilityListQuerySchema>;
export type CreateAvailabilityBlockInput = z.output<typeof CreateAvailabilityBlockSchema>;
export type AvailabilityBlockResult = z.infer<typeof AvailabilityBlockResultSchema>;
export type CancelAvailabilityBlockInput = z.output<typeof CancelAvailabilityBlockSchema>;

const scheduleRead = { kind: 'organization', permission: 'schedule.read' } as const;
const scheduleManage = { kind: 'organization', permission: 'schedule.manage' } as const;

export const schedulingRoutes = {
  schedule: defineRoute({
    operationId: 'getSchedule',
    method: 'get',
    path: '/schedule',
    summary:
      'Visits, people, working hours, time off and blocks for a calendar range of up to 42 days (SCH-001)',
    tags: ['Scheduling'],
    access: scheduleRead,
    request: { query: ScheduleQuerySchema },
    responses: { 200: ScheduleSchema },
  }),
  queue: defineRoute({
    operationId: 'getDispatchQueue',
    method: 'get',
    path: '/schedule/queue',
    summary: 'Unscheduled, unassigned and overdue visits, and open jobs with no visit (SCH-004)',
    tags: ['Scheduling'],
    access: scheduleRead,
    responses: { 200: DispatchQueueSchema },
  }),
  check: defineRoute({
    operationId: 'checkScheduleConflicts',
    method: 'post',
    path: '/schedule/conflicts',
    summary:
      'What stands in the way of these people working this window: visits, time off, blocks and working hours (SCH-003)',
    tags: ['Scheduling'],
    access: scheduleRead,
    request: { body: ConflictCheckSchema },
    responses: { 200: ConflictCheckResultSchema },
  }),
  listBlocks: defineRoute({
    operationId: 'listAvailabilityBlocks',
    method: 'get',
    path: '/availability-blocks',
    summary: 'Time off and manual blocks overlapping a range (SCH-005)',
    tags: ['Scheduling'],
    access: scheduleRead,
    request: { query: AvailabilityListQuerySchema },
    responses: { 200: z.object({ data: z.array(AvailabilityBlockSchema) }) },
  }),
  createBlock: defineRoute({
    operationId: 'createAvailabilityBlock',
    method: 'post',
    path: '/availability-blocks',
    summary: 'Record time off or block time for a team member; clashing visits are reported',
    tags: ['Scheduling'],
    access: scheduleManage,
    request: { body: CreateAvailabilityBlockSchema },
    responses: { 201: AvailabilityBlockResultSchema },
    errors: [409],
  }),
  cancelBlock: defineRoute({
    operationId: 'cancelAvailabilityBlock',
    method: 'post',
    path: '/availability-blocks/{blockId}/cancel',
    summary: 'Cancel time off or a block; it stays in history',
    tags: ['Scheduling'],
    access: scheduleManage,
    request: { params: z.object({ blockId: z.uuid() }), body: CancelAvailabilityBlockSchema },
    responses: { 200: AvailabilityBlockSchema },
    errors: [404, 409],
  }),
} as const;
