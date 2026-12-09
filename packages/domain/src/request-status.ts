/**
 * Request lifecycle (PRD 7.1, ruling C-5).
 * - `quoted` is set only by converting to a quote; `converted` only by converting to a job (or
 *   when a linked quote becomes a job). Neither can be chosen by hand.
 * - `declined` / `closed` reopen to `new`, which needs `request.reopen` and is audited.
 * - `converted` is terminal.
 */
export const REQUEST_STATUSES = [
  'new',
  'contacted',
  'qualified',
  'quoted',
  'converted',
  'declined',
  'closed',
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

/** Statuses counted as open work on lists and dashboards. */
export const OPEN_REQUEST_STATUSES: readonly RequestStatus[] = [
  'new',
  'contacted',
  'qualified',
  'quoted',
];

const MANUAL: Record<RequestStatus, readonly RequestStatus[]> = {
  new: ['contacted', 'qualified', 'declined', 'closed'],
  contacted: ['qualified', 'declined', 'closed'],
  qualified: ['declined', 'closed'],
  quoted: ['declined', 'closed'],
  converted: [],
  declined: ['new'],
  closed: ['new'],
};

export type RequestTransitionCheck =
  | { ok: true; reopen: boolean }
  | { ok: false; reason: 'same_status' | 'not_allowed' | 'conversion_only' | 'terminal' };

/** Whether a person may move a request from one status to another by hand. */
export function checkRequestTransition(
  from: RequestStatus,
  to: RequestStatus,
): RequestTransitionCheck {
  if (from === to) return { ok: false, reason: 'same_status' };
  if (from === 'converted') return { ok: false, reason: 'terminal' };
  if (to === 'quoted' || to === 'converted') return { ok: false, reason: 'conversion_only' };
  if (!MANUAL[from].includes(to)) return { ok: false, reason: 'not_allowed' };
  return { ok: true, reopen: from === 'declined' || from === 'closed' };
}

/** Next statuses a person may pick, for menus. */
export function manualRequestTransitions(from: RequestStatus): readonly RequestStatus[] {
  return MANUAL[from];
}
