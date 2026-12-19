import { Controller, Inject } from '@nestjs/common';
import {
  invitationRoutes,
  teamRoutes,
  type CreateInvitationInput,
  type Invitation,
  type InvitationPreview,
  type Member,
  type CreateRoleInput,
  type RoleSummary,
  type UpdateRoleInput,
  type UpdateMemberInput,
  type UpdateMemberProfileInput,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import {
  CurrentUser,
  Tenant,
  type AuthenticatedUser,
  type TenantContext,
} from '../../common/request-auth.js';
import { InvitationsService } from './invitations.service.js';
import { MembersService } from './members.service.js';
import { RolesService } from './roles.service.js';

@Controller()
export class TeamController {
  constructor(
    @Inject(RolesService) private readonly roles: RolesService,
    @Inject(InvitationsService) private readonly invitations: InvitationsService,
    @Inject(MembersService) private readonly members: MembersService,
  ) {}

  @Contract(teamRoutes.listMembers)
  async listMembers(@Tenant() tenant: TenantContext): Promise<{ data: Member[] }> {
    return { data: await this.members.list(tenant) };
  }

  @Contract(teamRoutes.updateMember)
  updateMember(
    @Tenant() tenant: TenantContext,
    @Input('params') params: { membershipId: string },
    @Input('body') body: UpdateMemberInput,
  ): Promise<Member> {
    return this.members.update(tenant, params.membershipId, body);
  }

  @Contract(teamRoutes.updateMemberProfile)
  updateMemberProfile(
    @Tenant() tenant: TenantContext,
    @Input('params') params: { membershipId: string },
    @Input('body') body: UpdateMemberProfileInput,
  ): Promise<Member> {
    return this.members.updateProfile(tenant, params.membershipId, body);
  }

  @Contract(teamRoutes.listRoles)
  async listRoles(@Tenant() tenant: TenantContext): Promise<{ data: RoleSummary[] }> {
    return { data: await this.roles.list(tenant) };
  }

  @Contract(teamRoutes.createRole)
  createRole(
    @Tenant() tenant: TenantContext,
    @Input('body') body: CreateRoleInput,
  ): Promise<RoleSummary> {
    return this.roles.create(tenant, body);
  }

  @Contract(teamRoutes.updateRole)
  updateRole(
    @Tenant() tenant: TenantContext,
    @Input('params') params: { roleId: string },
    @Input('body') body: UpdateRoleInput,
  ): Promise<RoleSummary> {
    return this.roles.update(tenant, params.roleId, body);
  }

  @Contract(teamRoutes.deleteRole)
  deleteRole(
    @Tenant() tenant: TenantContext,
    @Input('params') params: { roleId: string },
  ): Promise<void> {
    return this.roles.remove(tenant, params.roleId);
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
