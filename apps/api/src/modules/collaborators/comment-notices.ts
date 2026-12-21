import {
  activeStaff,
  and,
  eq,
  isNotNull,
  isNull,
  organizations,
  projectCollaborators,
  queueNotification,
  sql,
  workProjects,
  type Transaction,
} from '@fsm/database';

/** At most one "new comments" email an hour per collaborator, whatever the team writes. */
const COLLABORATOR_EMAIL_GAP = sql`interval '1 hour'`;

const base = (publicUrl: string) => publicUrl.replace(/\/$/, '');

async function names(tx: Transaction, organizationId: string, projectId: string) {
  const [row] = await tx
    .select({ organizationName: organizations.displayName, projectName: workProjects.name })
    .from(workProjects)
    .innerJoin(organizations, eq(organizations.id, workProjects.organizationId))
    .where(and(eq(workProjects.organizationId, organizationId), eq(workProjects.id, projectId)));
  return row!;
}

/**
 * VIS-020: a team member commented on a photo of a project shared with outside collaborators.
 * Every collaborator who may comment, has not turned these emails off and is still allowed in
 * gets a short notice with a link, never the comment itself: they read it after signing in.
 * Each collaborator is claimed with a conditional update, so a busy thread sends one email an
 * hour, not one per comment.
 */
export async function noticeCollaboratorsOfTeamComment(
  tx: Transaction,
  input: { organizationId: string; projectId: string; authorUserId: string; publicUrl: string },
): Promise<number> {
  const org = input.organizationId;
  const claimed = await tx
    .update(projectCollaborators)
    .set({ lastCommentEmailAt: sql`now()` })
    .where(
      and(
        eq(projectCollaborators.organizationId, org),
        eq(projectCollaborators.projectId, input.projectId),
        isNotNull(projectCollaborators.userId),
        isNull(projectCollaborators.revokedAt),
        eq(projectCollaborators.commentEmails, true),
        sql`${projectCollaborators.userId} <> ${input.authorUserId}`,
        sql`'comment' = any(${projectCollaborators.capabilities})`,
        sql`(${projectCollaborators.accessExpiresAt} is null or ${projectCollaborators.accessExpiresAt} > now())`,
        sql`(${projectCollaborators.lastCommentEmailAt} is null or ${projectCollaborators.lastCommentEmailAt} <= now() - ${COLLABORATOR_EMAIL_GAP})`,
      ),
    )
    .returning({
      id: projectCollaborators.id,
      email: projectCollaborators.email,
      name: projectCollaborators.name,
    });
  if (claimed.length === 0) return 0;
  const { organizationName, projectName } = await names(tx, org, input.projectId);
  for (const c of claimed) {
    await queueNotification(tx, {
      organizationId: org,
      template: 'collaborator_comment',
      eventType: 'collaborator.comment_email_requested',
      aggregateType: 'project',
      aggregateId: input.projectId,
      recipient: { email: c.email },
      entity: { type: 'project', id: input.projectId },
      payload: {
        organizationDisplayName: organizationName,
        recipientName: c.name,
        projectName,
        collaborationUrl: `${base(input.publicUrl)}/collaborate/${c.id}`,
      },
    });
  }
  return claimed.length;
}

/**
 * VIS-020: an outside collaborator commented. The team member who invited them hears about it,
 * unless they turned "Collaborator comments" off or are no longer an active member.
 */
export async function noticeInviterOfCollaboratorComment(
  tx: Transaction,
  input: {
    organizationId: string;
    projectId: string;
    invitedByUserId: string;
    collaboratorName: string;
    body: string;
    publicUrl: string;
  },
): Promise<boolean> {
  const [inviter] = await activeStaff(tx, input.organizationId, [input.invitedByUserId]);
  if (!inviter) return false;
  const { organizationName, projectName } = await names(tx, input.organizationId, input.projectId);
  await queueNotification(tx, {
    organizationId: input.organizationId,
    template: 'collaborator_reply',
    category: 'collaborator_comments',
    eventType: 'collaborator.reply_email_requested',
    aggregateType: 'project',
    aggregateId: input.projectId,
    recipient: { email: inviter.email, userId: inviter.userId },
    entity: { type: 'project', id: input.projectId },
    inApp: {
      headline: `${input.collaboratorName} commented on ${projectName}.`,
      path: `/app/projects/${input.projectId}`,
    },
    payload: {
      organizationDisplayName: organizationName,
      recipientName: inviter.name,
      collaboratorName: input.collaboratorName,
      projectName,
      excerpt: input.body.length > 280 ? `${input.body.slice(0, 279)}…` : input.body,
      projectUrl: `${base(input.publicUrl)}/app/projects/${input.projectId}`,
    },
  });
  return true;
}
