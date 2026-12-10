/**
 * Photo reports and share links (PRD v1.1 C.5.7, C.5.8; VIS-019, VIS-021). Pure rules shared by
 * the API, the worker and the web app.
 */

/** P0 template set (C.5.7); the block editor and custom templates are P1. */
export const REPORT_TEMPLATES = ['completion', 'inspection', 'progress', 'damage'] as const;
export type ReportTemplate = (typeof REPORT_TEMPLATES)[number];

export const REPORT_TEMPLATE_LABELS: Record<ReportTemplate, string> = {
  completion: 'Completion report',
  inspection: 'Inspection report',
  progress: 'Progress update',
  damage: 'Damage report',
};

/**
 * Each generated revision is frozen. It waits for review, is approved (which supersedes the
 * previously approved revision) and can be revoked. "Shared" is derived from active links.
 */
export const REPORT_REVISION_STATES = [
  'pending_review',
  'approved',
  'superseded',
  'revoked',
] as const;
export type ReportRevisionState = (typeof REPORT_REVISION_STATES)[number];

export const REPORT_PDF_STATUSES = ['pending', 'ready', 'failed'] as const;
export type ReportPdfStatus = (typeof REPORT_PDF_STATUSES)[number];

export type ReportRevisionAction = 'approve' | 'revoke' | 'share';

/** What can be done with a revision. Only a rendered revision can be approved or shared. */
export function reportRevisionActions(
  state: ReportRevisionState,
  pdfStatus: ReportPdfStatus,
): ReportRevisionAction[] {
  switch (state) {
    case 'pending_review':
      return pdfStatus === 'ready' ? ['approve', 'revoke'] : ['revoke'];
    case 'approved':
      return ['share', 'revoke'];
    case 'superseded':
      return ['revoke'];
    case 'revoked':
      return [];
  }
}

/** Allowed state moves; the database enforces the same table. */
export const REPORT_REVISION_TRANSITIONS: Record<ReportRevisionState, ReportRevisionState[]> = {
  pending_review: ['approved', 'revoked'],
  approved: ['superseded', 'revoked'],
  superseded: ['revoked'],
  revoked: [],
};

export const REPORT_MAX_ITEMS = 60;

// ---- Share links (VIS-019) ----------------------------------------------------------------------

export const SHARE_LINK_KINDS = ['report', 'gallery'] as const;
export type ShareLinkKind = (typeof SHARE_LINK_KINDS)[number];

export const SHARE_ACCESS_OUTCOMES = [
  'viewed',
  'downloaded',
  'denied_expired',
  'denied_revoked',
  'denied_passcode',
] as const;
export type ShareAccessOutcome = (typeof SHARE_ACCESS_OUTCOMES)[number];

/** Links always expire (least privilege, C.5.8). */
export const SHARE_LINK_DEFAULT_DAYS = 30;
export const SHARE_LINK_MAX_DAYS = 365;
export const SHARE_GALLERY_MAX_ITEMS = 100;

export type ShareLinkState = 'active' | 'expired' | 'revoked';

export function shareLinkState(
  link: { revokedAt: Date | string | null; expiresAt: Date | string },
  now: Date,
): ShareLinkState {
  if (link.revokedAt) return 'revoked';
  return new Date(link.expiresAt).getTime() <= now.getTime() ? 'expired' : 'active';
}

/** A passcode is optional; when set it must be at least this long. */
export const SHARE_PASSCODE_MIN = 4;
export const SHARE_PASSCODE_MAX = 64;
