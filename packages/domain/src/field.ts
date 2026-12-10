import type { VisitStatus } from './job-status.js';

/**
 * Technician actions on an assigned visit (TEC-003/004, PRD 7.3). Each moves the visit's
 * execution status and, where it marks travel or arrival, opens or closes the technician's
 * time entry. Offline devices send these later with the time they happened.
 */
export const FIELD_ACTIONS = ['en_route', 'arrive', 'start_work', 'complete'] as const;
export type FieldAction = (typeof FIELD_ACTIONS)[number];

export const TIME_ENTRY_KINDS = ['travel', 'on_site'] as const;
export type TimeEntryKind = (typeof TIME_ENTRY_KINDS)[number];

const FIELD_RULES: Record<
  FieldAction,
  { from: readonly VisitStatus[]; to: VisitStatus; stop: boolean; start: TimeEntryKind | null }
> = {
  en_route: { from: ['scheduled', 'dispatched'], to: 'en_route', stop: true, start: 'travel' },
  arrive: {
    from: ['scheduled', 'dispatched', 'en_route'],
    to: 'on_site',
    stop: true,
    start: 'on_site',
  },
  start_work: { from: ['on_site'], to: 'in_progress', stop: false, start: null },
  complete: { from: ['on_site', 'in_progress'], to: 'completed', stop: true, start: null },
};

export type FieldActionCheck =
  | { ok: true; to: VisitStatus; stopOpenEntry: boolean; startEntry: TimeEntryKind | null }
  | { ok: false };

export function checkFieldAction(from: VisitStatus, action: FieldAction): FieldActionCheck {
  const rule = FIELD_RULES[action];
  if (!rule.from.includes(from)) return { ok: false };
  return { ok: true, to: rule.to, stopOpenEntry: rule.stop, startEntry: rule.start };
}

/** The actions open to a technician on a visit in this status, in the order they happen. */
export function fieldActions(from: VisitStatus): FieldAction[] {
  return FIELD_ACTIONS.filter((a) => FIELD_RULES[a].from.includes(from));
}

/** How far a device's clock may be ahead of the server's before its time is refused. */
export const MAX_DEVICE_CLOCK_SKEW_MS = 5 * 60_000;
/** How long an offline action may wait in a queue and still be accepted. */
export const MAX_OFFLINE_AGE_MS = 7 * 86_400_000;

export type OccurredAtProblem = 'in_future' | 'too_old';

/** Validates a device-reported time against the server's clock. */
export function checkOccurredAt(occurredMs: number, nowMs: number): OccurredAtProblem | null {
  if (occurredMs > nowMs + MAX_DEVICE_CLOCK_SKEW_MS) return 'in_future';
  if (occurredMs < nowMs - MAX_OFFLINE_AGE_MS) return 'too_old';
  return null;
}
