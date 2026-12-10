import { describe, expect, it } from 'vitest';
import {
  checkJobAction,
  checkVisitAction,
  checkVisitWindow,
  isJobEditable,
  isVisitAssignable,
  JOB_ACTIONS,
  JOB_STATUSES,
  jobActions,
  syncJobWithVisits,
  VISIT_ACTIONS,
  VISIT_STATUSES,
  visitActions,
} from './job-status.js';

describe('[JOB-001][PRD 7.3] job lifecycle', () => {
  const allowed: Record<string, string[]> = {
    draft: ['mark_ready', 'cancel'],
    ready: ['hold', 'cancel'],
    scheduled: ['hold', 'cancel'],
    in_progress: ['hold'],
    on_hold: ['resume', 'cancel'],
    completed: [],
    cancelled: [],
  };

  it('allows exactly the listed actions from every status', () => {
    for (const status of JOB_STATUSES) {
      expect(jobActions(status)).toEqual(allowed[status]);
      for (const action of JOB_ACTIONS) {
        expect(checkJobAction(status, action).ok).toBe(allowed[status]!.includes(action));
      }
    }
  });

  it('derives scheduled from the visits', () => {
    expect(syncJobWithVisits('draft', true)).toBe('scheduled');
    expect(syncJobWithVisits('ready', true)).toBe('scheduled');
    expect(syncJobWithVisits('scheduled', false)).toBe('ready');
    expect(syncJobWithVisits('scheduled', true)).toBe('scheduled');
    expect(syncJobWithVisits('on_hold', true)).toBe('on_hold');
    expect(syncJobWithVisits('cancelled', true)).toBe('cancelled');
    expect(syncJobWithVisits('draft', false)).toBe('draft');
  });

  it('locks completed and cancelled jobs', () => {
    expect(JOB_STATUSES.filter((s) => !isJobEditable(s))).toEqual(['completed', 'cancelled']);
  });
});

describe('[JOB-003][PRD 7.3] visit lifecycle', () => {
  it('allows scheduling, unscheduling and cancelling only from the right statuses', () => {
    const table = Object.fromEntries(VISIT_STATUSES.map((s) => [s, visitActions(s)]));
    expect(table).toEqual({
      unscheduled: ['schedule', 'cancel'],
      scheduled: ['schedule', 'unschedule', 'cancel'],
      dispatched: ['cancel'],
      en_route: ['cancel'],
      on_site: [],
      in_progress: [],
      completed: [],
      cancelled: [],
      missed: [],
    });
    for (const s of VISIT_STATUSES) {
      for (const a of VISIT_ACTIONS) {
        expect(checkVisitAction(s, a).ok).toBe(table[s]!.includes(a));
      }
    }
  });

  it('allows assignment changes until the visit is finished', () => {
    expect(VISIT_STATUSES.filter((s) => !isVisitAssignable(s))).toEqual([
      'completed',
      'cancelled',
      'missed',
    ]);
  });

  it('validates visit windows', () => {
    const start = Date.UTC(2026, 2, 8, 9);
    expect(checkVisitWindow(start, start + 3_600_000)).toBeNull();
    expect(checkVisitWindow(start, start)).toBe('end_before_start');
    expect(checkVisitWindow(start, start - 1)).toBe('end_before_start');
    expect(checkVisitWindow(start, start + 15 * 86_400_000)).toBe('too_long');
  });
});
