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

export type ReportRevisionAction = 'approve' | 'revoke' | 'share' | 'sign';

/**
 * What can be done with a revision. Only a rendered revision can be approved or shared; only the
 * approved one can be signed (VIS-025), and a signed revision is never revoked.
 */
export function reportRevisionActions(
  state: ReportRevisionState,
  pdfStatus: ReportPdfStatus,
  signed = false,
): ReportRevisionAction[] {
  const revoke: ReportRevisionAction[] = signed ? [] : ['revoke'];
  switch (state) {
    case 'pending_review':
      return pdfStatus === 'ready' ? ['approve', ...revoke] : revoke;
    case 'approved':
      return ['share', 'sign', ...revoke];
    case 'superseded':
      return revoke;
    case 'revoked':
      return [];
  }
}

/** Why the signer signs (VIS-025, C.5.7: "intent"). */
export const REPORT_SIGNATURE_INTENTS = ['approve', 'acknowledge', 'accept_completion'] as const;
export type ReportSignatureIntent = (typeof REPORT_SIGNATURE_INTENTS)[number];

export const REPORT_SIGNATURE_INTENT_LABELS: Record<ReportSignatureIntent, string> = {
  approve: 'Approve this report',
  acknowledge: 'Acknowledge receipt of this report',
  accept_completion: 'Accept the work as complete',
};

/** The default statement for each intent; a remote signer always sees this one. */
export const REPORT_SIGNATURE_STATEMENTS: Record<ReportSignatureIntent, string> = {
  approve: 'I have reviewed this report and approve it.',
  acknowledge: 'I confirm I have received this report.',
  accept_completion: 'I accept the work shown in this report as complete.',
};

/**
 * The consent the signer gives before signing. It is stored with the signature, word for word.
 * Signatures are evidence of acknowledgement, not a legal guarantee (TEC-005).
 */
export const REPORT_SIGNATURE_CONSENT =
  'I agree to sign this document electronically, and that my signature here is as valid as my signature on paper.';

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
  'signed',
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
