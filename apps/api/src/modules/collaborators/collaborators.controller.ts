import { Controller, Inject } from '@nestjs/common';
import {
  collaboratorRoutes,
  type Collaboration,
  type CollaborationComment,
  type CollaborationPreferences,
  type CollaborationPhoto,
  type CollaborationPreview,
  type CollaborationSummary,
  type CollaborationUpload,
  type Collaborator,
  type CollaboratorInvitation,
  type CreateCollaborationCommentInput,
  type CreateCollaborationUploadInput,
  type CreateCollaboratorInput,
  type UpdateCollaboratorInput,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import {
  CurrentUser,
  Tenant,
  type AuthenticatedUser,
  type TenantContext,
} from '../../common/request-auth.js';
import { CollaborationsService } from './collaborations.service.js';
import { CollaboratorsService } from './collaborators.service.js';

@Controller()
export class CollaboratorsController {
  constructor(
    @Inject(CollaboratorsService) private readonly collaborators: CollaboratorsService,
    @Inject(CollaborationsService) private readonly collaborations: CollaborationsService,
  ) {}

  @Contract(collaboratorRoutes.list)
  list(
    @Tenant() tenant: TenantContext,
    @Input('params') params: { projectId: string },
  ): Promise<{ data: Collaborator[] }> {
    return this.collaborators.list(tenant, params.projectId);
  }

  @Contract(collaboratorRoutes.create)
  create(
    @Tenant() tenant: TenantContext,
    @Input('params') params: { projectId: string },
    @Input('body') body: CreateCollaboratorInput,
  ): Promise<CollaboratorInvitation> {
    return this.collaborators.create(tenant, params.projectId, body);
  }

  @Contract(collaboratorRoutes.update)
  update(
    @Tenant() tenant: TenantContext,
    @Input('params') params: { collaboratorId: string },
    @Input('body') body: UpdateCollaboratorInput,
  ): Promise<Collaborator> {
    return this.collaborators.update(tenant, params.collaboratorId, body);
  }

  @Contract(collaboratorRoutes.resend)
  resend(
    @Tenant() tenant: TenantContext,
    @Input('params') params: { collaboratorId: string },
  ): Promise<CollaboratorInvitation> {
    return this.collaborators.resend(tenant, params.collaboratorId);
  }

  @Contract(collaboratorRoutes.revoke)
  revoke(
    @Tenant() tenant: TenantContext,
    @Input('params') params: { collaboratorId: string },
  ): Promise<Collaborator> {
    return this.collaborators.revoke(tenant, params.collaboratorId);
  }

  @Contract(collaboratorRoutes.preview)
  preview(@Input('body') body: { token: string }): Promise<CollaborationPreview> {
    return this.collaborations.preview(body.token);
  }

  @Contract(collaboratorRoutes.accept)
  accept(
    @CurrentUser() user: AuthenticatedUser,
    @Input('body') body: { token: string },
  ): Promise<CollaborationSummary> {
    return this.collaborations.accept(user, body.token);
  }

  @Contract(collaboratorRoutes.mine)
  mine(@CurrentUser() user: AuthenticatedUser): Promise<{ data: CollaborationSummary[] }> {
    return this.collaborations.mine(user);
  }

  @Contract(collaboratorRoutes.get)
  get(
    @CurrentUser() user: AuthenticatedUser,
    @Input('params') params: { collaborationId: string },
  ): Promise<Collaboration> {
    return this.collaborations.get(user, params.collaborationId);
  }

  @Contract(collaboratorRoutes.comments)
  comments(
    @CurrentUser() user: AuthenticatedUser,
    @Input('params') params: { collaborationId: string },
    @Input('query') query: { mediaId: string },
  ): Promise<{ data: CollaborationComment[] }> {
    return this.collaborations.comments(user, params.collaborationId, query.mediaId);
  }

  @Contract(collaboratorRoutes.comment)
  comment(
    @CurrentUser() user: AuthenticatedUser,
    @Input('params') params: { collaborationId: string },
    @Input('body') body: CreateCollaborationCommentInput,
  ): Promise<CollaborationComment> {
    return this.collaborations.comment(user, params.collaborationId, body);
  }

  @Contract(collaboratorRoutes.updatePreferences)
  updatePreferences(
    @CurrentUser() user: AuthenticatedUser,
    @Input('params') params: { collaborationId: string },
    @Input('body') body: CollaborationPreferences,
  ): Promise<CollaborationPreferences> {
    return this.collaborations.updatePreferences(user, params.collaborationId, body);
  }

  @Contract(collaboratorRoutes.upload)
  upload(
    @CurrentUser() user: AuthenticatedUser,
    @Input('params') params: { collaborationId: string },
    @Input('body') body: CreateCollaborationUploadInput,
  ): Promise<CollaborationUpload> {
    return this.collaborations.upload(user, params.collaborationId, body);
  }

  @Contract(collaboratorRoutes.completeUpload)
  completeUpload(
    @CurrentUser() user: AuthenticatedUser,
    @Input('params') params: { collaborationId: string; mediaId: string },
  ): Promise<CollaborationPhoto> {
    return this.collaborations.complete(user, params.collaborationId, params.mediaId);
  }
}
