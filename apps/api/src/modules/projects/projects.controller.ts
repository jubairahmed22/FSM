import { Controller, Inject } from '@nestjs/common';
import {
  projectRoutes,
  type ArchiveMediaInput,
  type CommentListQuery,
  type CreateCommentInput,
  type TagMediaInput,
  type CreateProjectInput,
  type CreateUploadInput,
  type MediaListQuery,
  type MoveMediaInput,
  type ProjectListQuery,
  type UpdateMediaInput,
  type UpdateProjectInput,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { ProjectsService } from './projects.service.js';

type Params = { projectId: string };
type MediaParams = { mediaId: string };
type CommentParams = { commentId: string };

@Controller()
export class ProjectsController {
  constructor(@Inject(ProjectsService) private readonly projects: ProjectsService) {}

  @Contract(projectRoutes.list)
  list(@Tenant() t: TenantContext, @Input('query') q: ProjectListQuery) {
    return this.projects.list(t, q);
  }

  @Contract(projectRoutes.create)
  create(@Tenant() t: TenantContext, @Input('body') body: CreateProjectInput) {
    return this.projects.create(t, body);
  }

  @Contract(projectRoutes.get)
  get(@Tenant() t: TenantContext, @Input('params') p: Params) {
    return this.projects.get(t, p.projectId);
  }

  @Contract(projectRoutes.update)
  update(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: UpdateProjectInput,
  ) {
    return this.projects.update(t, p.projectId, body);
  }

  @Contract(projectRoutes.archive)
  archive(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: { version: number },
  ) {
    return this.projects.setArchived(t, p.projectId, true, body.version);
  }

  @Contract(projectRoutes.restore)
  restore(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: { version: number },
  ) {
    return this.projects.setArchived(t, p.projectId, false, body.version);
  }

  @Contract(projectRoutes.activity)
  activity(@Tenant() t: TenantContext, @Input('params') p: Params) {
    return this.projects.activity(t, p.projectId);
  }

  @Contract(projectRoutes.createUpload)
  createUpload(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: CreateUploadInput,
  ) {
    return this.projects.createUpload(t, p.projectId, body);
  }

  @Contract(projectRoutes.complete)
  complete(@Tenant() t: TenantContext, @Input('params') p: MediaParams) {
    return this.projects.complete(t, p.mediaId);
  }

  @Contract(projectRoutes.listMedia)
  listMedia(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('query') q: MediaListQuery,
  ) {
    return this.projects.listMedia(t, p.projectId, q);
  }

  @Contract(projectRoutes.getMedia)
  getMedia(@Tenant() t: TenantContext, @Input('params') p: MediaParams) {
    return this.projects.getMedia(t, p.mediaId);
  }

  @Contract(projectRoutes.updateMedia)
  updateMedia(
    @Tenant() t: TenantContext,
    @Input('params') p: MediaParams,
    @Input('body') body: UpdateMediaInput,
  ) {
    return this.projects.updateMedia(t, p.mediaId, body);
  }

  @Contract(projectRoutes.moveMedia)
  moveMedia(
    @Tenant() t: TenantContext,
    @Input('params') p: MediaParams,
    @Input('body') body: MoveMediaInput,
  ) {
    return this.projects.moveMedia(t, p.mediaId, body);
  }

  @Contract(projectRoutes.archiveMedia)
  archiveMedia(
    @Tenant() t: TenantContext,
    @Input('params') p: MediaParams,
    @Input('body') body: ArchiveMediaInput,
  ) {
    return this.projects.archiveMedia(t, p.mediaId, body);
  }

  @Contract(projectRoutes.tags)
  tags(@Tenant() t: TenantContext) {
    return this.projects.tags(t);
  }

  @Contract(projectRoutes.labels)
  labels(@Tenant() t: TenantContext) {
    return this.projects.labels(t);
  }

  @Contract(projectRoutes.tagMedia)
  tagMedia(
    @Tenant() t: TenantContext,
    @Input('params') p: MediaParams,
    @Input('body') body: TagMediaInput,
  ) {
    return this.projects.tagMedia(t, p.mediaId, body);
  }

  @Contract(projectRoutes.comments)
  comments(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('query') q: CommentListQuery,
  ) {
    return this.projects.comments(t, p.projectId, q);
  }

  @Contract(projectRoutes.comment)
  comment(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: CreateCommentInput,
  ) {
    return this.projects.comment(t, p.projectId, body);
  }

  @Contract(projectRoutes.withdrawComment)
  withdrawComment(@Tenant() t: TenantContext, @Input('params') p: CommentParams) {
    return this.projects.withdrawComment(t, p.commentId);
  }
}
