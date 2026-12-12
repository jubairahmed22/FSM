import { Inject, Injectable } from '@nestjs/common';
import type {
  Collaborator,
  CollaboratorInvitation,
  CreateCollaboratorInput,
  UpdateCollaboratorInput,
} from '@fsm/contracts';
import {
  COLLABORATOR_CAPABILITY_LABELS,
  COLLABORATOR_INVITATION_DAYS,
  collaboratorStatus,
  type CollaboratorCapability,
} from '@fsm/domain';
import {
  and,
  asc,
  eq,
  memberships,
  organizations,
  projectCollaborators,
  queueNotification,
  recordAuditEvent,
  users,
  workProjects,
  type DatabaseHandle,
  type Transaction,
} from '@fsm/database';
import { ApiError, pgErrorOf } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { APP_CONFIG, type AppConfig } from '../../config.js';
import { DATABASE } from '../../database/database.module.js';
import { ProjectsService } from '../projects/projects.service.js';
import { collaboratorInviteUrl, newCollaboratorToken } from './collaborator-tokens.js';

type Row = typeof projectCollaborators.$inferSelect;
const iso = (d: Date | null) => (d ? d.toISOString() : null);
const invitationExpiry = () => new Date(Date.now() + COLLABORATOR_INVITATION_DAYS * 86_400_000);
const notFound = () => new ApiError(404, 'collaborator_not_found', 'Collaborator not found.');

export function presentCollaborator(row: Row, inviterName: string): Collaborator {
  return {
    id: row.id,
    projectId: row.projectId,
    email: row.email,
    name: row.name,
    capabilities: row.capabilities as CollaboratorCapability[],
    status: collaboratorStatus(row),
    invitedBy: { id: row.invitedByUserId, name: inviterName },
    invitationExpiresAt: row.invitationExpiresAt.toISOString(),
    acceptedAt: iso(row.acceptedAt),
    accessExpiresAt: iso(row.accessExpiresAt),
    revokedAt: iso(row.revokedAt),
    lastAccessAt: iso(row.lastAccessAt),
    createdAt: row.createdAt.toISOString(),
  };
}

/** VIS-020: staff invite, adjust and remove a project's external collaborators. */
@Injectable()
export class CollaboratorsService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  list(tenant: TenantContext, projectId: string): Promise<{ data: Collaborator[] }> {
    return this.projects.tx(tenant, async (tx) => {
      await this.projects.project(tx, tenant, projectId);
      const rows = await this.select(tx)
        .where(
          and(
            eq(projectCollaborators.organizationId, tenant.organizationId),
            eq(projectCollaborators.projectId, projectId),
          ),
        )
        .orderBy(asc(projectCollaborators.createdAt), asc(projectCollaborators.id));
      return { data: rows.map((r) => presentCollaborator(r.row, r.inviter)) };
    });
  }

  create(
    tenant: TenantContext,
    projectId: string,
    input: CreateCollaboratorInput,
  ): Promise<CollaboratorInvitation> {
    return this.projects.tx(tenant, async (tx) => {
      const project = await this.projects.project(tx, tenant, projectId);
      if (project.archivedAt) {
        throw new ApiError(409, 'project_archived', 'Restore the project before inviting anyone.');
      }
      const [member] = await tx
        .select({ id: memberships.id })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(
          and(
            eq(memberships.organizationId, tenant.organizationId),
            eq(memberships.status, 'active'),
            eq(users.email, input.email),
          ),
        );
      if (member) {
        throw new ApiError(
          409,
          'already_member',
          'That person is on your team and already works through their own account.',
        );
      }
      if (input.accessExpiresAt && new Date(input.accessExpiresAt) <= new Date()) {
        throw new ApiError(409, 'access_end_past', 'Choose an access end in the future.');
      }
      const { token, tokenHash } = newCollaboratorToken();
      let row: Row;
      try {
        [row] = (await tx
          .insert(projectCollaborators)
          .values({
            organizationId: tenant.organizationId,
            projectId,
            email: input.email,
            name: input.name,
            capabilities: input.capabilities,
            tokenHash,
            invitationExpiresAt: invitationExpiry(),
            invitedByUserId: tenant.userId,
            accessExpiresAt: input.accessExpiresAt ? new Date(input.accessExpiresAt) : null,
          })
          .returning()) as [Row];
      } catch (error) {
        if (pgErrorOf(error)?.constraint === 'project_collaborators_live_email_unique') {
          throw new ApiError(
            409,
            'collaborator_exists',
            'That email address is already invited to this project.',
          );
        }
        throw error;
      }
      await this.audit(tx, tenant, 'collaborator.invited', row, {
        email: row.email,
        capabilities: row.capabilities,
        accessExpiresAt: iso(row.accessExpiresAt),
      });
      await this.sendInvitation(tx, tenant, row, project.name, token);
      return {
        collaborator: await this.one(tx, tenant, row.id),
        inviteUrl: collaboratorInviteUrl(this.config.publicUrl, token),
      };
    });
  }

  update(
    tenant: TenantContext,
    collaboratorId: string,
    input: UpdateCollaboratorInput,
  ): Promise<Collaborator> {
    return this.projects.tx(tenant, async (tx) => {
      const before = await this.load(tx, tenant, collaboratorId);
      if (before.revokedAt) {
        throw new ApiError(409, 'collaborator_removed', 'This collaborator was removed.');
      }
      const changes: Partial<typeof projectCollaborators.$inferInsert> = {};
      const from: Record<string, unknown> = {};
      const to: Record<string, unknown> = {};
      if (
        input.capabilities !== undefined &&
        JSON.stringify([...input.capabilities].sort()) !==
          JSON.stringify([...before.capabilities].sort())
      ) {
        changes.capabilities = input.capabilities;
        from.capabilities = before.capabilities;
        to.capabilities = input.capabilities;
      }
      if (input.accessExpiresAt !== undefined) {
        const next = input.accessExpiresAt ? new Date(input.accessExpiresAt) : null;
        if (next && next <= new Date()) {
          throw new ApiError(409, 'access_end_past', 'Choose an access end in the future.');
        }
        if (next?.getTime() !== before.accessExpiresAt?.getTime()) {
          changes.accessExpiresAt = next;
          from.accessExpiresAt = iso(before.accessExpiresAt);
          to.accessExpiresAt = iso(next);
        }
      }
      if (Object.keys(changes).length > 0) {
        const [row] = await tx
          .update(projectCollaborators)
          .set(changes)
          .where(eq(projectCollaborators.id, collaboratorId))
          .returning();
        await this.audit(tx, tenant, 'collaborator.updated', row!, { email: row!.email, from, to });
      }
      return this.one(tx, tenant, collaboratorId);
    });
  }

  resend(tenant: TenantContext, collaboratorId: string): Promise<CollaboratorInvitation> {
    return this.projects.tx(tenant, async (tx) => {
      const before = await this.load(tx, tenant, collaboratorId);
      if (before.revokedAt || before.acceptedAt) {
        throw new ApiError(
          409,
          'invitation_closed',
          before.revokedAt ? 'This collaborator was removed.' : 'This invitation was accepted.',
        );
      }
      const project = await this.projects.project(tx, tenant, before.projectId);
      const { token, tokenHash } = newCollaboratorToken();
      const [row] = await tx
        .update(projectCollaborators)
        .set({ tokenHash, invitationExpiresAt: invitationExpiry() })
        .where(eq(projectCollaborators.id, collaboratorId))
        .returning();
      await this.audit(tx, tenant, 'collaborator.invitation_resent', row!, { email: row!.email });
      await this.sendInvitation(tx, tenant, row!, project.name, token);
      return {
        collaborator: await this.one(tx, tenant, collaboratorId),
        inviteUrl: collaboratorInviteUrl(this.config.publicUrl, token),
      };
    });
  }

  revoke(tenant: TenantContext, collaboratorId: string): Promise<Collaborator> {
    return this.projects.tx(tenant, async (tx) => {
      const before = await this.load(tx, tenant, collaboratorId);
      if (!before.revokedAt) {
        const [row] = await tx
          .update(projectCollaborators)
          .set({ revokedAt: new Date(), revokedByUserId: tenant.userId, tokenHash: null })
          .where(eq(projectCollaborators.id, collaboratorId))
          .returning();
        await this.audit(tx, tenant, 'collaborator.removed', row!, {
          email: row!.email,
          wasAccepted: before.acceptedAt !== null,
        });
      }
      return this.one(tx, tenant, collaboratorId);
    });
  }

  private select(tx: Transaction) {
    return tx
      .select({ row: projectCollaborators, inviter: users.name })
      .from(projectCollaborators)
      .innerJoin(users, eq(users.id, projectCollaborators.invitedByUserId))
      .$dynamic();
  }

  /** Loads a collaborator of a project the caller can see, locked for change. */
  private async load(tx: Transaction, tenant: TenantContext, id: string): Promise<Row> {
    const [row] = await tx
      .select({ row: projectCollaborators })
      .from(projectCollaborators)
      .innerJoin(
        workProjects,
        and(
          eq(workProjects.organizationId, projectCollaborators.organizationId),
          eq(workProjects.id, projectCollaborators.projectId),
        ),
      )
      .where(
        and(
          eq(projectCollaborators.organizationId, tenant.organizationId),
          eq(projectCollaborators.id, id),
          this.projects.visibility(tenant),
        ),
      )
      .for('update', { of: projectCollaborators });
    if (!row) throw notFound();
    return row.row;
  }

  private async one(tx: Transaction, tenant: TenantContext, id: string): Promise<Collaborator> {
    const [r] = await this.select(tx).where(
      and(
        eq(projectCollaborators.organizationId, tenant.organizationId),
        eq(projectCollaborators.id, id),
      ),
    );
    return presentCollaborator(r!.row, r!.inviter);
  }

  private async sendInvitation(
    tx: Transaction,
    tenant: TenantContext,
    row: Row,
    projectName: string,
    token: string,
  ) {
    const [facts] = await tx
      .select({ org: organizations.displayName, inviter: users.name })
      .from(organizations)
      .innerJoin(users, eq(users.id, tenant.userId))
      .where(eq(organizations.id, tenant.organizationId));
    await queueNotification(tx, {
      organizationId: tenant.organizationId,
      template: 'collaborator_invitation',
      eventType: 'collaborator.invitation_email_requested',
      aggregateType: 'project_collaborator',
      aggregateId: row.id,
      recipient: { email: row.email },
      entity: { type: 'project_collaborator', id: row.id },
      payload: {
        organizationDisplayName: facts!.org,
        inviterName: facts!.inviter,
        projectName,
        capabilities: (row.capabilities as CollaboratorCapability[]).map(
          (c) => COLLABORATOR_CAPABILITY_LABELS[c],
        ),
        expiresAt: row.invitationExpiresAt.toISOString(),
        acceptUrl: collaboratorInviteUrl(this.config.publicUrl, token),
      },
    });
  }

  private audit(
    tx: Transaction,
    tenant: TenantContext,
    action: string,
    row: Row,
    metadata: Record<string, unknown>,
  ) {
    return recordAuditEvent(tx, {
      organizationId: tenant.organizationId,
      actor: { type: 'user', userId: tenant.userId },
      action,
      entityType: 'project_collaborator',
      entityId: row.id,
      request: currentRequestContext(),
      metadata: { projectId: row.projectId, ...metadata },
    });
  }
}
