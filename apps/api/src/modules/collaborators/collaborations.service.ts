import { Inject, Injectable } from '@nestjs/common';
import type {
  Collaboration,
  CollaborationComment,
  CollaborationPreferences,
  CollaborationPhoto,
  CollaborationPreview,
  CollaborationSummary,
  CollaborationUpload,
  CreateCollaborationCommentInput,
  CreateCollaborationUploadInput,
  Media,
} from '@fsm/contracts';
import { collaboratorStatus, type CollaboratorCapability } from '@fsm/domain';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  mediaAssets,
  mediaVariants,
  or,
  organizations,
  projectCollaborators,
  projectComments,
  recordAuditEvent,
  sql,
  users,
  withTenant,
  workProjects,
  type DatabaseHandle,
  type Transaction,
} from '@fsm/database';
import { ApiError } from '../../common/api-error.js';
import type { AuthenticatedUser } from '../../common/request-auth.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { APP_CONFIG, type AppConfig } from '../../config.js';
import { DATABASE } from '../../database/database.module.js';
import { exportMarkup } from '../projects/export-markup.js';
import { ProjectsService } from '../projects/projects.service.js';
import { hashCollaboratorToken } from './collaborator-tokens.js';
import {
  noticeCollaboratorsOfTeamComment,
  noticeInviterOfCollaboratorComment,
} from './comment-notices.js';

type Row = typeof projectCollaborators.$inferSelect;
interface Access {
  row: Row;
  organizationName: string;
  projectName: string;
  tenant: TenantContext;
}

const LAST_ACCESS_THROTTLE_MS = 5 * 60_000;
const iso = (d: Date | null) => (d ? d.toISOString() : null);
const notFound = () =>
  new ApiError(404, 'collaboration_not_found', 'This project is no longer shared with you.');
const invitationNotFound = () =>
  new ApiError(404, 'invitation_not_found', 'This invitation link is not valid any more.');

/**
 * VIS-020: what an external collaborator sees and does. Every request re-reads the collaborator
 * row, so removal, expiry and capability changes apply at once; the project is reached through a
 * tenant context confined to that one project (`collaboratorProjectId`), never through membership.
 * Only photos are shown: videos and documents stay with the team.
 */
@Injectable()
export class CollaborationsService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private async invitationOrg(token: string) {
    const hash = hashCollaboratorToken(token);
    const result = await this.database.db.execute<{ org: string | null }>(
      sql`select collaborator_invitation_organization(${hash}) as org`,
    );
    const org = result.rows[0]?.org;
    if (!org) throw invitationNotFound();
    return { org, hash };
  }

  async preview(token: string): Promise<CollaborationPreview> {
    const { org, hash } = await this.invitationOrg(token);
    return withTenant(this.database.db, { organizationId: org }, async (tx) => {
      const [r] = await tx
        .select({
          row: projectCollaborators,
          organizationName: organizations.displayName,
          projectName: workProjects.name,
          inviterName: users.name,
        })
        .from(projectCollaborators)
        .innerJoin(organizations, eq(organizations.id, projectCollaborators.organizationId))
        .innerJoin(
          workProjects,
          and(
            eq(workProjects.organizationId, projectCollaborators.organizationId),
            eq(workProjects.id, projectCollaborators.projectId),
          ),
        )
        .innerJoin(users, eq(users.id, projectCollaborators.invitedByUserId))
        .where(eq(projectCollaborators.tokenHash, hash));
      if (!r) throw invitationNotFound();
      return {
        organizationName: r.organizationName,
        projectName: r.projectName,
        inviterName: r.inviterName,
        email: r.row.email,
        capabilities: r.row.capabilities as CollaboratorCapability[],
        status: collaboratorStatus(r.row),
      };
    });
  }

  async accept(user: AuthenticatedUser, token: string): Promise<CollaborationSummary> {
    const { org, hash } = await this.invitationOrg(token);
    const id = await withTenant(
      this.database.db,
      { organizationId: org, userId: user.id },
      async (tx) => {
        const [row] = await tx
          .select()
          .from(projectCollaborators)
          .where(eq(projectCollaborators.tokenHash, hash))
          .for('update');
        if (!row) throw invitationNotFound();
        const status = collaboratorStatus(row);
        if (status === 'expired') {
          throw new ApiError(
            409,
            'invitation_expired',
            'This invitation has expired. Ask the person who invited you to send a new one.',
          );
        }
        if (status !== 'invited') throw invitationNotFound();
        if (row.email.toLowerCase() !== user.email.toLowerCase()) {
          throw new ApiError(
            409,
            'invitation_email_mismatch',
            `This invitation was sent to ${row.email}. Sign in with that email address to accept it.`,
          );
        }
        await tx
          .update(projectCollaborators)
          .set({
            userId: user.id,
            acceptedAt: new Date(),
            tokenHash: null,
            lastAccessAt: new Date(),
          })
          .where(eq(projectCollaborators.id, row.id));
        await recordAuditEvent(tx, {
          organizationId: org,
          actor: { type: 'user', userId: user.id },
          action: 'collaborator.accepted',
          entityType: 'project_collaborator',
          entityId: row.id,
          request: currentRequestContext(),
          metadata: { projectId: row.projectId, email: row.email },
        });
        return row.id;
      },
    );
    return this.inAccess(user, id, (_tx, access) => Promise.resolve(this.summary(access)));
  }

  async mine(user: AuthenticatedUser): Promise<{ data: CollaborationSummary[] }> {
    const result = await this.database.db.execute<{ collaborator_id: string }>(
      sql`select collaborator_id from collaborator_access(${user.id})`,
    );
    const data: CollaborationSummary[] = [];
    for (const { collaborator_id } of result.rows) {
      try {
        data.push(
          await this.inAccess(
            user,
            collaborator_id,
            (_tx, a) => Promise.resolve(this.summary(a)),
            false,
          ),
        );
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 404)) throw error;
      }
    }
    data.sort((a, b) => a.projectName.localeCompare(b.projectName));
    return { data };
  }

  get(user: AuthenticatedUser, collaborationId: string): Promise<Collaboration> {
    return this.inAccess(user, collaborationId, async (tx, access) => {
      const org = access.row.organizationId;
      const assets = await tx
        .select()
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.organizationId, org),
            eq(mediaAssets.projectId, access.row.projectId),
            eq(mediaAssets.kind, 'photo'),
            isNull(mediaAssets.archivedAt),
            or(
              eq(mediaAssets.status, 'ready'),
              and(
                eq(mediaAssets.uploadedByCollaboratorId, access.row.id),
                inArray(mediaAssets.status, ['processing', 'failed']),
              ),
            ),
          ),
        )
        .orderBy(desc(mediaAssets.capturedAt), desc(mediaAssets.createdAt))
        .limit(500);
      return {
        ...this.summary(access),
        you: { name: user.name, email: user.email },
        commentEmails: access.row.commentEmails,
        photos: await this.photos(tx, access, assets),
      };
    });
  }

  /** VIS-020: the collaborator's own choice about emails for new team comments. */
  updatePreferences(
    user: AuthenticatedUser,
    collaborationId: string,
    input: CollaborationPreferences,
  ): Promise<CollaborationPreferences> {
    return this.inAccess(user, collaborationId, async (tx, access) => {
      if (access.row.commentEmails !== input.commentEmails) {
        await tx
          .update(projectCollaborators)
          .set({ commentEmails: input.commentEmails })
          .where(eq(projectCollaborators.id, access.row.id));
        await recordAuditEvent(tx, {
          organizationId: access.row.organizationId,
          actor: { type: 'user', userId: user.id },
          action: 'collaborator.preferences_updated',
          entityType: 'project_collaborator',
          entityId: access.row.id,
          request: currentRequestContext(),
          metadata: { projectId: access.row.projectId, commentEmails: input.commentEmails },
        });
      }
      return { commentEmails: input.commentEmails };
    });
  }

  comments(
    user: AuthenticatedUser,
    collaborationId: string,
    mediaId: string,
  ): Promise<{ data: CollaborationComment[] }> {
    return this.inAccess(user, collaborationId, async (tx, access) => {
      this.require(access, 'comment');
      await this.photo(tx, access, mediaId);
      const rows = await tx
        .select({ comment: projectComments, name: users.name })
        .from(projectComments)
        .innerJoin(users, eq(users.id, projectComments.authorUserId))
        .where(
          and(
            eq(projectComments.organizationId, access.row.organizationId),
            eq(projectComments.projectId, access.row.projectId),
            eq(projectComments.assetId, mediaId),
            isNull(projectComments.withdrawnAt),
          ),
        )
        .orderBy(asc(projectComments.id))
        .limit(500);
      return { data: rows.map((r) => this.presentComment(access, r.comment, r.name)) };
    });
  }

  comment(
    user: AuthenticatedUser,
    collaborationId: string,
    input: CreateCollaborationCommentInput,
  ): Promise<CollaborationComment> {
    return this.inAccess(user, collaborationId, async (tx, access) => {
      this.require(access, 'comment');
      await this.photo(tx, access, input.mediaId);
      const [row] = await tx
        .insert(projectComments)
        .values({
          organizationId: access.row.organizationId,
          projectId: access.row.projectId,
          assetId: input.mediaId,
          body: input.body,
          authorUserId: user.id,
          authorCollaboratorId: access.row.id,
        })
        .returning();
      await recordAuditEvent(tx, {
        organizationId: access.row.organizationId,
        actor: { type: 'user', userId: user.id },
        action: 'comment.created',
        entityType: 'comment',
        entityId: row!.id,
        request: currentRequestContext(),
        metadata: {
          projectId: access.row.projectId,
          mediaId: input.mediaId,
          collaboratorId: access.row.id,
        },
      });
      await noticeInviterOfCollaboratorComment(tx, {
        organizationId: access.row.organizationId,
        projectId: access.row.projectId,
        invitedByUserId: access.row.invitedByUserId,
        collaboratorName: access.row.name,
        body: input.body,
        publicUrl: this.config.publicUrl,
      });
      // Other collaborators on the project read the thread too.
      await noticeCollaboratorsOfTeamComment(tx, {
        organizationId: access.row.organizationId,
        projectId: access.row.projectId,
        authorUserId: user.id,
        publicUrl: this.config.publicUrl,
      });
      return this.presentComment(access, row!, user.name);
    });
  }

  async upload(
    user: AuthenticatedUser,
    collaborationId: string,
    input: CreateCollaborationUploadInput,
  ): Promise<CollaborationUpload> {
    const access = await this.inAccess(user, collaborationId, (_tx, a) => {
      this.require(a, 'upload');
      return Promise.resolve(a);
    });
    const session = await this.projects.createUpload(access.tenant, access.row.projectId, {
      ...input,
      visitId: null,
      category: null,
      capturedTzOffsetMinutes: null,
      location: null,
      device: null,
    });
    return { photo: this.fromMedia(session.media), upload: session.upload };
  }

  async complete(
    user: AuthenticatedUser,
    collaborationId: string,
    mediaId: string,
  ): Promise<CollaborationPhoto> {
    const access = await this.inAccess(user, collaborationId, async (tx, a) => {
      this.require(a, 'upload');
      const [asset] = await tx
        .select({ id: mediaAssets.id })
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.organizationId, a.row.organizationId),
            eq(mediaAssets.id, mediaId),
            eq(mediaAssets.uploadedByCollaboratorId, a.row.id),
          ),
        );
      if (!asset) throw new ApiError(404, 'media_not_found', 'Photo not found.');
      return a;
    });
    return this.fromMedia(await this.projects.complete(access.tenant, mediaId));
  }

  // ---- Helpers ----------------------------------------------------------------------------------

  /** Resolves the collaboration for this user, refusing it when removed, expired or archived. */
  private async inAccess<T>(
    user: AuthenticatedUser,
    collaborationId: string,
    fn: (tx: Transaction, access: Access) => Promise<T>,
    touch = true,
  ): Promise<T> {
    const result = await this.database.db.execute<{ organization_id: string }>(
      sql`select organization_id from collaborator_access(${user.id}) where collaborator_id = ${collaborationId}`,
    );
    const org = result.rows[0]?.organization_id;
    if (!org) throw notFound();
    return withTenant(this.database.db, { organizationId: org, userId: user.id }, async (tx) => {
      const [r] = await tx
        .select({
          row: projectCollaborators,
          organizationName: organizations.displayName,
          projectName: workProjects.name,
          archivedAt: workProjects.archivedAt,
        })
        .from(projectCollaborators)
        .innerJoin(organizations, eq(organizations.id, projectCollaborators.organizationId))
        .innerJoin(
          workProjects,
          and(
            eq(workProjects.organizationId, projectCollaborators.organizationId),
            eq(workProjects.id, projectCollaborators.projectId),
          ),
        )
        .where(
          and(
            eq(projectCollaborators.organizationId, org),
            eq(projectCollaborators.id, collaborationId),
            eq(projectCollaborators.userId, user.id),
          ),
        );
      if (!r || r.archivedAt || collaboratorStatus(r.row) !== 'active') throw notFound();
      if (
        touch &&
        (!r.row.lastAccessAt || Date.now() - r.row.lastAccessAt.getTime() > LAST_ACCESS_THROTTLE_MS)
      ) {
        await tx
          .update(projectCollaborators)
          .set({ lastAccessAt: new Date() })
          .where(eq(projectCollaborators.id, r.row.id));
      }
      const capabilities = r.row.capabilities as CollaboratorCapability[];
      return fn(tx, {
        row: r.row,
        organizationName: r.organizationName,
        projectName: r.projectName,
        tenant: {
          organizationId: org,
          userId: user.id,
          membershipId: '',
          roleId: '',
          permissions: new Set(capabilities.includes('upload') ? ['media.upload'] : []),
          collaboratorProjectId: r.row.projectId,
          collaboratorId: r.row.id,
        } as TenantContext,
      });
    });
  }

  private summary(access: Access): CollaborationSummary {
    return {
      id: access.row.id,
      organizationName: access.organizationName,
      projectName: access.projectName,
      capabilities: access.row.capabilities as CollaboratorCapability[],
      accessExpiresAt: iso(access.row.accessExpiresAt),
    };
  }

  private require(access: Access, capability: CollaboratorCapability) {
    if (!(access.row.capabilities as string[]).includes(capability)) {
      throw new ApiError(
        403,
        'capability_missing',
        capability === 'upload'
          ? 'You were not given permission to add photos to this project.'
          : 'You were not given permission to comment on this project.',
      );
    }
  }

  /** A photo of the shared project the collaborator may see. */
  private async photo(tx: Transaction, access: Access, mediaId: string) {
    const [asset] = await tx
      .select({ id: mediaAssets.id })
      .from(mediaAssets)
      .where(
        and(
          eq(mediaAssets.organizationId, access.row.organizationId),
          eq(mediaAssets.projectId, access.row.projectId),
          eq(mediaAssets.id, mediaId),
          eq(mediaAssets.kind, 'photo'),
          eq(mediaAssets.status, 'ready'),
          isNull(mediaAssets.archivedAt),
        ),
      );
    if (!asset) throw new ApiError(404, 'media_not_found', 'Photo not found.');
  }

  private async photos(
    tx: Transaction,
    access: Access,
    assets: (typeof mediaAssets.$inferSelect)[],
  ): Promise<CollaborationPhoto[]> {
    if (assets.length === 0) return [];
    const org = access.row.organizationId;
    const ids = assets.map((a) => a.id);
    const [previews, markup, counts] = await Promise.all([
      tx
        .select({ assetId: mediaVariants.assetId, key: mediaVariants.objectKey })
        .from(mediaVariants)
        .where(
          and(
            eq(mediaVariants.organizationId, org),
            inArray(mediaVariants.assetId, ids),
            eq(mediaVariants.purpose, 'preview'),
          ),
        ),
      exportMarkup(tx, org, ids),
      (access.row.capabilities as string[]).includes('comment')
        ? tx
            .select({ assetId: projectComments.assetId, n: sql<number>`count(*)::int` })
            .from(projectComments)
            .where(
              and(
                eq(projectComments.organizationId, org),
                inArray(projectComments.assetId, ids),
                isNull(projectComments.withdrawnAt),
              ),
            )
            .groupBy(projectComments.assetId)
        : Promise.resolve([] as { assetId: string | null; n: number }[]),
    ]);
    const previewKey = new Map(previews.map((p) => [p.assetId, p.key]));
    const commentCount = new Map(counts.map((c) => [c.assetId, Number(c.n)]));
    return Promise.all(
      assets.map(async (a) => {
        // Blurred areas are never shown outside the team (VIS-009): use the redacted copy, and
        // show nothing until it exists.
        const redaction = markup.get(a.id)?.redaction ?? null;
        const key =
          a.status !== 'ready'
            ? null
            : redaction
              ? redaction.status === 'ready'
                ? redaction.key
                : null
              : (previewKey.get(a.id) ?? null);
        return {
          id: a.id,
          caption: a.caption,
          capturedAt: iso(a.capturedAt),
          uploadedAt: iso(a.uploadedAt),
          status: a.status === 'ready' ? 'ready' : a.status === 'failed' ? 'failed' : 'processing',
          imageUrl: key ? await this.projects.signView(key) : null,
          width: a.width,
          height: a.height,
          uploadedByYou: a.uploadedByCollaboratorId === access.row.id,
          commentCount: commentCount.get(a.id) ?? 0,
        } satisfies CollaborationPhoto;
      }),
    );
  }

  private fromMedia(media: Media): CollaborationPhoto {
    return {
      id: media.id,
      caption: media.caption,
      capturedAt: media.capturedAt,
      uploadedAt: media.uploadedAt,
      status:
        media.status === 'ready' ? 'ready' : media.status === 'failed' ? 'failed' : 'processing',
      imageUrl: null,
      width: media.width,
      height: media.height,
      uploadedByYou: true,
      commentCount: 0,
    };
  }

  private presentComment(
    access: Access,
    c: typeof projectComments.$inferSelect,
    name: string,
  ): CollaborationComment {
    const kind =
      c.authorCollaboratorId === access.row.id
        ? 'you'
        : c.authorCollaboratorId
          ? 'collaborator'
          : 'team';
    return {
      id: c.id,
      mediaId: c.assetId,
      body: c.body,
      author: { name: kind === 'team' ? access.organizationName : name, kind },
      createdAt: c.createdAt.toISOString(),
    };
  }
}
