import type { JobStatus } from './job-status.js';

/**
 * CFG-002: custom job statuses are an organization's names for stages within one fixed job
 * status ("Waiting for parts" under On hold, "Awaiting permit" under Ready). Rules only read the
 * fixed status, so a custom status can never move a job through the workflow.
 */
export const CUSTOM_STATUS_NAME_MAX = 40;
/** Active custom statuses allowed under one fixed status. */
export const MAX_CUSTOM_STATUSES_PER_STATUS = 10;

export interface CustomStatusRef {
  baseStatus: JobStatus;
  archived: boolean;
}

/**
 * Why a custom status cannot be put on a job in `status`, or null when it can. Archived ones stay
 * on the jobs that have them but are not chosen again.
 */
export function customStatusRefusal(
  status: JobStatus,
  custom: CustomStatusRef,
): 'archived' | 'other_status' | null {
  if (custom.archived) return 'archived';
  if (custom.baseStatus !== status) return 'other_status';
  return null;
}
