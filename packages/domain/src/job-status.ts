/**
 * Job, visit and assignment lifecycles (PRD 7.3).
 * - The job status summarises the work; it is not the calendar slot. "Scheduled" is derived
 *   from the job's visits: a draft or ready job with a scheduled visit becomes scheduled, and a
 *   scheduled job whose visits are all unscheduled or cancelled returns to ready.
 * - Clients never write a status. They send explicit actions, which the server validates.
 * - Execution states (in progress, completed, dispatched, on site…) arrive with the field app
 *   and completion rules (JOB-005, TEC-*); their values exist now so the data model is stable.
 */
export const JOB_STATUSES = [
  'draft',
  'ready',
  'scheduled',
  'in_progress',
  'on_hold',
  'completed',
  'cancelled',
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const JOB_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export type JobPriority = (typeof JOB_PRIORITIES)[number];

export const JOB_ACTIONS = ['mark_ready', 'hold', 'resume', 'cancel'] as const;
export type JobAction = (typeof JOB_ACTIONS)[number];

const JOB_RULES: Record<JobAction, { from: readonly JobStatus[]; to: JobStatus }> = {
  mark_ready: { from: ['draft'], to: 'ready' },
  hold: { from: ['ready', 'scheduled', 'in_progress'], to: 'on_hold' },
  // Resuming lands on ready; syncJobWithVisits then moves it to scheduled when it has visits.
  resume: { from: ['on_hold'], to: 'ready' },
  cancel: { from: ['draft', 'ready', 'scheduled', 'on_hold'], to: 'cancelled' },
};

/** Actions that need a reason, which is stored and audited. */
export const JOB_ACTIONS_NEEDING_REASON: readonly JobAction[] = ['hold', 'cancel'];

/** Statuses counted as open work on lists. */
export const OPEN_JOB_STATUSES: readonly JobStatus[] = [
  'draft',
  'ready',
  'scheduled',
  'in_progress',
  'on_hold',
];

export type JobActionCheck = { ok: true; to: JobStatus } | { ok: false };

export function checkJobAction(from: JobStatus, action: JobAction): JobActionCheck {
  const rule = JOB_RULES[action];
  return rule.from.includes(from) ? { ok: true, to: rule.to } : { ok: false };
}

export function jobActions(from: JobStatus): JobAction[] {
  return JOB_ACTIONS.filter((a) => JOB_RULES[a].from.includes(from));
}

/**
 * Jobs that can be completed (JOB-005): booked or under way. Completion also needs every visit
 * finished and the job's requirements met, or an audited override.
 */
export const COMPLETABLE_JOB_STATUSES: readonly JobStatus[] = ['ready', 'scheduled', 'in_progress'];

/** Header, lines and visits can change until the job is completed or cancelled. */
export function isJobEditable(status: JobStatus): boolean {
  return status !== 'completed' && status !== 'cancelled';
}

/** The job status after its visits changed. */
export function syncJobWithVisits(status: JobStatus, hasScheduledVisit: boolean): JobStatus {
  if (hasScheduledVisit && (status === 'draft' || status === 'ready')) return 'scheduled';
  if (!hasScheduledVisit && status === 'scheduled') return 'ready';
  return status;
}

export const VISIT_STATUSES = [
  'unscheduled',
  'scheduled',
  'dispatched',
  'en_route',
  'on_site',
  'in_progress',
  'completed',
  'cancelled',
  'missed',
] as const;
export type VisitStatus = (typeof VISIT_STATUSES)[number];

/** Visits whose time slot counts as booked. */
export const BOOKED_VISIT_STATUSES: readonly VisitStatus[] = [
  'scheduled',
  'dispatched',
  'en_route',
  'on_site',
  'in_progress',
];

export const VISIT_ACTIONS = ['schedule', 'unschedule', 'cancel'] as const;
export type VisitAction = (typeof VISIT_ACTIONS)[number];

const VISIT_RULES: Record<VisitAction, { from: readonly VisitStatus[]; to: VisitStatus }> = {
  // Scheduling an already scheduled visit is a reschedule.
  schedule: { from: ['unscheduled', 'scheduled'], to: 'scheduled' },
  unschedule: { from: ['scheduled'], to: 'unscheduled' },
  cancel: { from: ['unscheduled', 'scheduled', 'dispatched', 'en_route'], to: 'cancelled' },
};

export type VisitActionCheck = { ok: true; to: VisitStatus } | { ok: false };

export function checkVisitAction(from: VisitStatus, action: VisitAction): VisitActionCheck {
  const rule = VISIT_RULES[action];
  return rule.from.includes(from) ? { ok: true, to: rule.to } : { ok: false };
}

export function visitActions(from: VisitStatus): VisitAction[] {
  return VISIT_ACTIONS.filter((a) => VISIT_RULES[a].from.includes(from));
}

/** Technicians can be added or removed until the visit is finished. */
export function isVisitAssignable(status: VisitStatus): boolean {
  return status !== 'completed' && status !== 'cancelled' && status !== 'missed';
}

export const ASSIGNMENT_STATUSES = [
  'assigned',
  'accepted',
  'started',
  'completed',
  'removed',
] as const;
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];

/** Longest single visit window; longer work is split into several visits. */
export const MAX_VISIT_MINUTES = 14 * 24 * 60;

export type VisitWindowProblem = 'end_before_start' | 'too_long';

/** Validates a visit window given as instants (epoch milliseconds). */
export function checkVisitWindow(startMs: number, endMs: number): VisitWindowProblem | null {
  if (endMs <= startMs) return 'end_before_start';
  if (endMs - startMs > MAX_VISIT_MINUTES * 60_000) return 'too_long';
  return null;
}
