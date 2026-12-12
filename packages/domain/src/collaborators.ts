/**
 * External project collaborators (VIS-020, PRD v1.1 C.5.8). An outside person (a subcontractor,
 * an inspector, an architect) signs in with their own account and works on one invited project.
 * Every collaborator sees the project's ready photos (blurred copies where marked up; videos and
 * documents are not shown, so embedded metadata never leaves); anything more is an explicit
 * capability. They never see the organization directory, other
 * projects, customers, pricing, documents or capture locations.
 */
export const COLLABORATOR_CAPABILITIES = ['upload', 'comment'] as const;
export type CollaboratorCapability = (typeof COLLABORATOR_CAPABILITIES)[number];

export const COLLABORATOR_CAPABILITY_LABELS: Record<CollaboratorCapability, string> = {
  upload: 'Add photos',
  comment: 'Read and write comments',
};

/** Invitation links stay valid for 14 days; resending issues a fresh link. */
export const COLLABORATOR_INVITATION_DAYS = 14;

export const COLLABORATOR_STATUSES = ['invited', 'active', 'expired', 'revoked'] as const;
export type CollaboratorStatus = (typeof COLLABORATOR_STATUSES)[number];

export const COLLABORATOR_STATUS_LABELS: Record<CollaboratorStatus, string> = {
  invited: 'Invited',
  active: 'Active',
  expired: 'Expired',
  revoked: 'Removed',
};

/**
 * Where a collaborator stands at `now`. Revocation wins; an accepted collaborator's access can
 * end on a date; an unaccepted invitation expires.
 */
export function collaboratorStatus(
  row: {
    revokedAt: Date | null;
    acceptedAt: Date | null;
    invitationExpiresAt: Date;
    accessExpiresAt: Date | null;
  },
  now: Date = new Date(),
): CollaboratorStatus {
  if (row.revokedAt) return 'revoked';
  if (row.acceptedAt) {
    return row.accessExpiresAt && row.accessExpiresAt <= now ? 'expired' : 'active';
  }
  return row.invitationExpiresAt <= now ? 'expired' : 'invited';
}
