import { Controller, Inject } from '@nestjs/common';
import {
  invitationRoutes,
  teamRoutes,
  type CreateInvitationInput,
  type Invitation,
  type InvitationPreview,
  type Member,
  type RoleSummary,
} from '@fsm/contracts';
import {
  asc,
  eq,
  memberships,
  rolePermissions,
  roles,
  users,
  withTenant,
  type DatabaseHandle,
} from '@fsm/database';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import {
  CurrentUser,
  Tenant,
  type AuthenticatedUser,
  type TenantContext,
} from '../../common/request-auth.js';
import { DATABASE } from '../../database/database.module.js';
import { InvitationsService } from './invitations.service.js';

@Controller()
export class TeamController {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(InvitationsService) private readonly invitations: InvitationsService,
  ) {}

  @Contract(teamRoutes.listMembers)
  async listMembers(@Tenant() tenant: TenantContext): Promise<{ data: Member[] }> {
    const rows = await withTenant(this.database.db, tenant, (tx) =>
      tx
        .select({
          id: memberships.id,
          status: memberships.status,
          joinedAt: memberships.createdAt,
          userId: users.id,
          userName: users.name,
          userEmail: users.email,
          roleId: roles.id,
          roleName: roles.name,
          roleSystemKey: roles.systemKey,
        })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .innerJoin(roles, eq(roles.id, memberships.roleId))
        .where(eq(memberships.organizationId, tenant.organizationId))
        .orderBy(asc(users.name)),
    );
    return {
      data: rows.map((r) => ({
        id: r.id,
        status: r.status,
        joinedAt: r.joinedAt.toISOString(),
        user: { id: r.userId, name: r.userName, email: r.userEmail },
        role: { id: r.roleId, name: r.roleName, systemKey: r.roleSystemKey },
      })),
    };
  }

  @Contract(teamRoutes.listRoles)
  async listRoles(@Tenant() tenant: TenantContext): Promise<{ data: RoleSummary[] }> {
    return withTenant(this.database.db, tenant, async (tx) => {
      const roleRows = await tx
        .select({
          id: roles.id,
          name: roles.name,
          systemKey: roles.systemKey,
          description: roles.description,
        })
        .from(roles)
        .orderBy(asc(roles.createdAt));
      const grants = await tx
        .select({ roleId: rolePermissions.roleId, key: rolePermissions.permissionKey })
        .from(rolePermissions);
      return {
        data: roleRows.map((role) => ({
          ...role,
          permissions: grants
            .filter((g) => g.roleId === role.id)
            .map((g) => g.key)
            .sort(),
        })),
      };
    });
  }

  @Contract(invitationRoutes.list)
  async listInvitations(@Tenant() tenant: TenantContext): Promise<{ data: Invitation[] }> {
    return { data: await this.invitations.list(tenant) };
  }

  @Contract(invitationRoutes.create)
  createInvitation(
    @Tenant() tenant: TenantContext,
    @Input('body') body: CreateInvitationInput,
  ): Promise<Invitation> {
    return this.invitations.create(tenant, body);
  }

  @Contract(invitationRoutes.resend)
  resendInvitation(
    @Tenant() tenant: TenantContext,
    @Input('params') params: { invitationId: string },
  ): Promise<Invitation> {
    return this.invitations.resend(tenant, params.invitationId);
  }

  @Contract(invitationRoutes.revoke)
  revokeInvitation(
    @Tenant() tenant: TenantContext,
    @Input('params') params: { invitationId: string },
  ): Promise<Invitation> {
    return this.invitations.revoke(tenant, params.invitationId);
  }

  @Contract(invitationRoutes.preview)
  previewInvitation(@Input('body') body: { token: string }): Promise<InvitationPreview> {
    return this.invitations.preview(body.token);
  }

  @Contract(invitationRoutes.accept)
  acceptInvitation(
    @CurrentUser() user: AuthenticatedUser,
    @Input('body') body: { token: string },
  ): Promise<{ organizationId: string }> {
    return this.invitations.accept(user, body.token);
  }
}
