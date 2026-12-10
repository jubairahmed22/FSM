import { Inject, Injectable } from '@nestjs/common';
import type { Invitation, InvitationPreview } from '@fsm/contracts';
import {
  and,
  desc,
  enqueueOutboxEvent,
  queueNotification,
  eq,
  invitations,
  memberships,
  organizations,
  recordAuditEvent,
  rolePermissions,
  roles,
  sql,
  users,
  withTenant,
  type DatabaseHandle,
  type Transaction,
} from '@fsm/database';
import { ApiError } from '../../common/api-error.js';
import type { AuthenticatedUser, TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { APP_CONFIG, type AppConfig } from '../../config.js';
import { DATABASE } from '../../database/database.module.js';
import {
  hashInvitationToken,
  INVITATION_TTL_MS,
  invitationUrl,
  newInvitationToken,
} from './invitation-tokens.js';

type StoredStatus = 'pending' | 'accepted' | 'revoked';

function effectiveStatus(status: StoredStatus, expiresAt: Date, now = new Date()) {
  return status === 'pending' && expiresAt <= now ? ('expired' as const) : status;
}

@Injectable()
export class InvitationsService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  list(tenant: TenantContext): Promise<Invitation[]> {
    return withTenant(this.database.db, tenant, async (tx) => {
      const rows = await this.select(tx)
        .where(eq(invitations.status, 'pending'))
        .orderBy(desc(invitations.createdAt));
      return rows.map(toInvitation);
    });
  }

  /** ORG-003: invite by email with a role. The inviter cannot grant more than they hold. */
  create(tenant: TenantContext, input: { email: string; roleId: string }): Promise<Invitation> {
    return withTenant(this.database.db, tenant, async (tx) => {
      const role = await this.grantableRole(tx, tenant, input.roleId);

      const [existing] = await tx
        .select({ status: memberships.status })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(
          and(eq(memberships.organizationId, tenant.organizationId), eq(users.email, input.email)),
        );
      if (existing?.status === 'active') {
        throw new ApiError(409, 'already_member', 'That person is already a member of this team.');
      }

      // Re-inviting replaces the open invitation, so only the newest link works.
      await tx
        .update(invitations)
        .set({ status: 'revoked', revokedAt: new Date() })
        .where(
          and(
            eq(invitations.organizationId, tenant.organizationId),
            eq(invitations.email, input.email),
            eq(invitations.status, 'pending'),
          ),
        );

      const { token, tokenHash } = newInvitationToken();
      const [created] = await tx
        .insert(invitations)
        .values({
          organizationId: tenant.organizationId,
          email: input.email,
          roleId: role.id,
          invitedByUserId: tenant.userId,
          tokenHash,
          expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
        })
        .returning({ id: invitations.id });

      await recordAuditEvent(tx, {
        organizationId: tenant.organizationId,
        actor: { type: 'user', userId: tenant.userId },
        action: 'invitation.created',
        entityType: 'invitation',
        entityId: created!.id,
        request: currentRequestContext(),
        metadata: { email: input.email, roleId: role.id, roleName: role.name },
      });
      await this.enqueueEmail(tx, tenant, created!.id, token);
      return this.get(tx, created!.id);
    });
  }

  resend(tenant: TenantContext, invitationId: string): Promise<Invitation> {
    return withTenant(this.database.db, tenant, async (tx) => {
      const current = await this.get(tx, invitationId, true);
      if (current.status === 'accepted' || current.status === 'revoked') {
        throw new ApiError(
          409,
          'invitation_closed',
          `This invitation was already ${current.status}.`,
        );
      }
      await this.grantableRole(tx, tenant, current.role.id);
      const { token, tokenHash } = newInvitationToken();
      await tx
        .update(invitations)
        .set({ tokenHash, expiresAt: new Date(Date.now() + INVITATION_TTL_MS) })
        .where(eq(invitations.id, invitationId));
      await recordAuditEvent(tx, {
        organizationId: tenant.organizationId,
        actor: { type: 'user', userId: tenant.userId },
        action: 'invitation.resent',
        entityType: 'invitation',
        entityId: invitationId,
        request: currentRequestContext(),
        metadata: { email: current.email },
      });
      await this.enqueueEmail(tx, tenant, invitationId, token);
      return this.get(tx, invitationId);
    });
  }

  revoke(tenant: TenantContext, invitationId: string): Promise<Invitation> {
    return withTenant(this.database.db, tenant, async (tx) => {
      const current = await this.get(tx, invitationId, true);
      if (current.status === 'accepted' || current.status === 'revoked') {
        throw new ApiError(
          409,
          'invitation_closed',
          `This invitation was already ${current.status}.`,
        );
      }
      await tx
        .update(invitations)
        .set({ status: 'revoked', revokedAt: new Date() })
        .where(eq(invitations.id, invitationId));
      await recordAuditEvent(tx, {
        organizationId: tenant.organizationId,
        actor: { type: 'user', userId: tenant.userId },
        action: 'invitation.revoked',
        entityType: 'invitation',
        entityId: invitationId,
        request: currentRequestContext(),
        metadata: { email: current.email },
      });
      return this.get(tx, invitationId);
    });
  }

  /** Public: what a link is for. Unknown tokens are indistinguishable from malformed ones. */
  async preview(token: string): Promise<InvitationPreview> {
    const tokenHash = hashInvitationToken(token);
    const organizationId = await this.organizationFor(tokenHash);
    return withTenant(this.database.db, { organizationId }, async (tx) => {
      const [row] = await tx
        .select({
          organizationDisplayName: organizations.displayName,
          roleName: roles.name,
          inviterName: users.name,
          email: invitations.email,
          status: invitations.status,
          expiresAt: invitations.expiresAt,
        })
        .from(invitations)
        .innerJoin(organizations, eq(organizations.id, invitations.organizationId))
        .innerJoin(roles, eq(roles.id, invitations.roleId))
        .innerJoin(users, eq(users.id, invitations.invitedByUserId))
        .where(eq(invitations.tokenHash, tokenHash));
      if (!row) throw notFound();
      const { expiresAt, status, ...rest } = row;
      return { ...rest, status: effectiveStatus(status, expiresAt) };
    });
  }

  /** The signed-in user joins the organization with the invited role. Safe to retry. */
  async accept(user: AuthenticatedUser, token: string): Promise<{ organizationId: string }> {
    const tokenHash = hashInvitationToken(token);
    const organizationId = await this.organizationFor(tokenHash);
    return withTenant(this.database.db, { organizationId, userId: user.id }, async (tx) => {
      const [invitation] = await tx
        .select({
          id: invitations.id,
          email: invitations.email,
          roleId: invitations.roleId,
          status: invitations.status,
          expiresAt: invitations.expiresAt,
          acceptedByUserId: invitations.acceptedByUserId,
          organizationStatus: organizations.status,
        })
        .from(invitations)
        .innerJoin(organizations, eq(organizations.id, invitations.organizationId))
        .where(eq(invitations.tokenHash, tokenHash))
        .for('update', { of: invitations });
      if (!invitation || invitation.organizationStatus !== 'active') throw notFound();

      if (invitation.status === 'accepted' && invitation.acceptedByUserId === user.id) {
        return { organizationId };
      }
      const status = effectiveStatus(invitation.status, invitation.expiresAt);
      if (status === 'expired') {
        throw new ApiError(
          409,
          'invitation_expired',
          'This invitation has expired. Ask for a new one.',
        );
      }
      if (status !== 'pending') {
        throw new ApiError(409, 'invitation_closed', 'This invitation is no longer valid.');
      }
      if (invitation.email.toLowerCase() !== user.email.toLowerCase()) {
        throw new ApiError(
          403,
          'invitation_email_mismatch',
          `This invitation was sent to a different email address. Sign in as ${invitation.email} to accept it.`,
        );
      }

      const [membership] = await tx
        .insert(memberships)
        .values({ organizationId, userId: user.id, roleId: invitation.roleId })
        .onConflictDoUpdate({
          target: [memberships.organizationId, memberships.userId],
          set: { roleId: invitation.roleId, status: 'active' },
        })
        .returning({ id: memberships.id });
      await tx
        .update(invitations)
        .set({ status: 'accepted', acceptedAt: new Date(), acceptedByUserId: user.id })
        .where(eq(invitations.id, invitation.id));
      await recordAuditEvent(tx, {
        organizationId,
        actor: { type: 'user', userId: user.id },
        action: 'invitation.accepted',
        entityType: 'invitation',
        entityId: invitation.id,
        request: currentRequestContext(),
        metadata: { membershipId: membership!.id, roleId: invitation.roleId },
      });
      await enqueueOutboxEvent(tx, {
        organizationId,
        eventType: 'membership.created',
        aggregateType: 'membership',
        aggregateId: membership!.id,
        payload: { userId: user.id, roleId: invitation.roleId },
      });
      return { organizationId };
    });
  }

  private async organizationFor(tokenHash: string): Promise<string> {
    const result = await this.database.db.execute<{ organization_id: string | null }>(
      sql`select invitation_organization_id(${tokenHash}) as organization_id`,
    );
    const organizationId = result.rows[0]?.organization_id;
    if (!organizationId) throw notFound();
    return organizationId;
  }

  /** Privilege-escalation guard: a role may only be granted by someone holding all of it. */
  private async grantableRole(tx: Transaction, tenant: TenantContext, roleId: string) {
    const [role] = await tx
      .select({ id: roles.id, name: roles.name })
      .from(roles)
      .where(eq(roles.id, roleId));
    if (!role) throw new ApiError(422, 'role_not_found', 'Choose one of this team’s roles.');
    const granted = await tx
      .select({ key: rolePermissions.permissionKey })
      .from(rolePermissions)
      .where(eq(rolePermissions.roleId, roleId));
    if (granted.some(({ key }) => !tenant.permissions.has(key))) {
      throw new ApiError(
        403,
        'role_not_grantable',
        'You cannot invite someone with permissions you do not have.',
      );
    }
    return role;
  }

  private async enqueueEmail(
    tx: Transaction,
    tenant: TenantContext,
    invitationId: string,
    token: string,
  ) {
    const [details] = await tx
      .select({
        email: invitations.email,
        expiresAt: invitations.expiresAt,
        roleName: roles.name,
        organizationDisplayName: organizations.displayName,
        inviterName: users.name,
      })
      .from(invitations)
      .innerJoin(roles, eq(roles.id, invitations.roleId))
      .innerJoin(organizations, eq(organizations.id, invitations.organizationId))
      .innerJoin(users, eq(users.id, invitations.invitedByUserId))
      .where(eq(invitations.id, invitationId));
    // The link is the only copy of the raw token; the outbox row is internal and the worker
    // hands it straight to the mail transport.
    await queueNotification(tx, {
      organizationId: tenant.organizationId,
      template: 'invitation',
      eventType: 'invitation.email_requested',
      aggregateType: 'invitation',
      aggregateId: invitationId,
      recipient: { email: details!.email },
      entity: { type: 'invitation', id: invitationId },
      payload: {
        organizationDisplayName: details!.organizationDisplayName,
        inviterName: details!.inviterName,
        roleName: details!.roleName,
        expiresAt: details!.expiresAt.toISOString(),
        acceptUrl: invitationUrl(this.config.publicUrl, token),
      },
    });
  }

  private select(tx: Transaction) {
    return tx
      .select({
        id: invitations.id,
        email: invitations.email,
        status: invitations.status,
        expiresAt: invitations.expiresAt,
        createdAt: invitations.createdAt,
        roleId: roles.id,
        roleName: roles.name,
        inviterId: users.id,
        inviterName: users.name,
      })
      .from(invitations)
      .innerJoin(roles, eq(roles.id, invitations.roleId))
      .innerJoin(users, eq(users.id, invitations.invitedByUserId))
      .$dynamic();
  }

  private async get(tx: Transaction, invitationId: string, forUpdate = false): Promise<Invitation> {
    const query = this.select(tx).where(eq(invitations.id, invitationId));
    const [row] = await (forUpdate ? query.for('update', { of: invitations }) : query);
    if (!row) throw new ApiError(404, 'invitation_not_found', 'Invitation not found.');
    return toInvitation(row);
  }
}

function notFound() {
  return new ApiError(404, 'invitation_not_found', 'This invitation link is not valid.');
}

function toInvitation(row: {
  id: string;
  email: string;
  status: StoredStatus;
  expiresAt: Date;
  createdAt: Date;
  roleId: string;
  roleName: string;
  inviterId: string;
  inviterName: string;
}): Invitation {
  return {
    id: row.id,
    email: row.email,
    role: { id: row.roleId, name: row.roleName },
    invitedBy: { id: row.inviterId, name: row.inviterName },
    status: effectiveStatus(row.status, row.expiresAt),
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}
