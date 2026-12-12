import { Controller, Inject } from '@nestjs/common';
import {
  projectRoutes,
  type AnnotationQuery,
  type BulkActionInput,
  type BulkDownloadInput,
  type CreateAlbumInput,
  type MediaFeedQuery,
  type UpdateAlbumInput,
  type ArchiveMediaInput,
  type CreateComparisonInput,
  type SaveAnnotationInput,
  type UpdateComparisonInput,
  type CommentListQuery,
  type CreateCommentInput,
  type TagMediaInput,
  type CreateProjectInput,
  type CreateProjectGroupInput,
  type CreateProjectBoardInput,
  type PlaceBoardCardInput,
  type UpdateProjectBoardInput,
  type ProjectGroupListQuery,
  type ProjectViewQuery,
  type SetProjectGroupsInput,
  type UpdateProjectGroupInput,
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
import { LibraryService } from './library.service.js';
import { MarkupService } from './markup.service.js';
import { ProjectsService } from './projects.service.js';
import { ProjectBoardsService } from './project-boards.service.js';
import { ProjectGroupsService } from './project-groups.service.js';
import { QrCodesService } from './qr-codes.service.js';

type Params = { projectId: string };
type MediaParams = { mediaId: string };
type CommentParams = { commentId: string };
type ComparisonParams = { comparisonId: string };
type AlbumParams = { albumId: string };

@Controller()
export class ProjectsController {
  constructor(
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(MarkupService) private readonly markup: MarkupService,
    @Inject(LibraryService) private readonly library: LibraryService,
    @Inject(QrCodesService) private readonly qr: QrCodesService,
    @Inject(ProjectGroupsService) private readonly groupsService: ProjectGroupsService,
    @Inject(ProjectBoardsService) private readonly boardsService: ProjectBoardsService,
  ) {}

  @Contract(projectRoutes.boards)
  boards(@Tenant() t: TenantContext, @Input('query') q: ProjectGroupListQuery) {
    return this.boardsService.list(t, q);
  }

  @Contract(projectRoutes.createBoard)
  createBoard(@Tenant() t: TenantContext, @Input('body') body: CreateProjectBoardInput) {
    return this.boardsService.create(t, body);
  }

  @Contract(projectRoutes.getBoard)
  getBoard(@Tenant() t: TenantContext, @Input('params') p: { boardId: string }) {
    return this.boardsService.get(t, p.boardId);
  }

  @Contract(projectRoutes.updateBoard)
  updateBoard(
    @Tenant() t: TenantContext,
    @Input('params') p: { boardId: string },
    @Input('body') body: UpdateProjectBoardInput,
  ) {
    return this.boardsService.update(t, p.boardId, body);
  }

  @Contract(projectRoutes.archiveBoard)
  archiveBoard(
    @Tenant() t: TenantContext,
    @Input('params') p: { boardId: string },
    @Input('body') body: { version: number },
  ) {
    return this.boardsService.setArchived(t, p.boardId, true, body.version);
  }

  @Contract(projectRoutes.restoreBoard)
  restoreBoard(
    @Tenant() t: TenantContext,
    @Input('params') p: { boardId: string },
    @Input('body') body: { version: number },
  ) {
    return this.boardsService.setArchived(t, p.boardId, false, body.version);
  }

  @Contract(projectRoutes.placeCard)
  placeCard(
    @Tenant() t: TenantContext,
    @Input('params') p: { boardId: string },
    @Input('body') body: PlaceBoardCardInput,
  ) {
    return this.boardsService.place(t, p.boardId, body);
  }

  @Contract(projectRoutes.removeCard)
  removeCard(
    @Tenant() t: TenantContext,
    @Input('params') p: { boardId: string; projectId: string },
  ) {
    return this.boardsService.remove(t, p.boardId, p.projectId);
  }

  @Contract(projectRoutes.groups)
  groups(@Tenant() t: TenantContext, @Input('query') q: ProjectGroupListQuery) {
    return this.groupsService.list(t, q);
  }

  @Contract(projectRoutes.createGroup)
  createGroup(@Tenant() t: TenantContext, @Input('body') body: CreateProjectGroupInput) {
    return this.groupsService.create(t, body);
  }

  @Contract(projectRoutes.getGroup)
  getGroup(@Tenant() t: TenantContext, @Input('params') p: { groupId: string }) {
    return this.groupsService.get(t, p.groupId);
  }

  @Contract(projectRoutes.updateGroup)
  updateGroup(
    @Tenant() t: TenantContext,
    @Input('params') p: { groupId: string },
    @Input('body') body: UpdateProjectGroupInput,
  ) {
    return this.groupsService.update(t, p.groupId, body);
  }

  @Contract(projectRoutes.archiveGroup)
  archiveGroup(
    @Tenant() t: TenantContext,
    @Input('params') p: { groupId: string },
    @Input('body') body: { version: number },
  ) {
    return this.groupsService.setArchived(t, p.groupId, true, body.version);
  }

  @Contract(projectRoutes.restoreGroup)
  restoreGroup(
    @Tenant() t: TenantContext,
    @Input('params') p: { groupId: string },
    @Input('body') body: { version: number },
  ) {
    return this.groupsService.setArchived(t, p.groupId, false, body.version);
  }

  @Contract(projectRoutes.setGroups)
  setGroups(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: SetProjectGroupsInput,
  ) {
    return this.groupsService.setProjectGroups(t, p.projectId, body);
  }

  @Contract(projectRoutes.view)
  view(@Tenant() t: TenantContext, @Input('query') q: ProjectViewQuery) {
    return this.groupsService.view(t, q);
  }

  @Contract(projectRoutes.qrCode)
  qrCode(@Tenant() t: TenantContext, @Input('params') p: Params) {
    return this.qr.get(t, p.projectId);
  }

  @Contract(projectRoutes.createQrCode)
  createQrCode(@Tenant() t: TenantContext, @Input('params') p: Params) {
    return this.qr.create(t, p.projectId);
  }

  @Contract(projectRoutes.revokeQrCode)
  revokeQrCode(@Tenant() t: TenantContext, @Input('params') p: Params) {
    return this.qr.revoke(t, p.projectId);
  }

  @Contract(projectRoutes.qrLabel)
  qrLabel(@Tenant() t: TenantContext, @Input('params') p: Params) {
    return this.qr.label(t, p.projectId);
  }

  @Contract(projectRoutes.resolveQrCode)
  resolveQrCode(@Tenant() t: TenantContext, @Input('params') p: { token: string }) {
    return this.qr.resolve(t, p.token);
  }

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

  @Contract(projectRoutes.restoreMedia)
  restoreMedia(
    @Tenant() t: TenantContext,
    @Input('params') p: MediaParams,
    @Input('body') body: { version: number },
  ) {
    return this.projects.restoreMedia(t, p.mediaId, body.version);
  }

  @Contract(projectRoutes.downloadMedia)
  downloadMedia(@Tenant() t: TenantContext, @Input('params') p: MediaParams) {
    return this.projects.downloadMedia(t, p.mediaId);
  }

  @Contract(projectRoutes.downloadWatermarked)
  downloadWatermarked(@Tenant() t: TenantContext, @Input('params') p: MediaParams) {
    return this.projects.watermarked(t, p.mediaId);
  }

  @Contract(projectRoutes.mediaHistory)
  mediaHistory(@Tenant() t: TenantContext, @Input('params') p: MediaParams) {
    return this.projects.mediaHistory(t, p.mediaId);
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

  @Contract(projectRoutes.annotations)
  annotations(
    @Tenant() t: TenantContext,
    @Input('params') p: MediaParams,
    @Input('query') q: AnnotationQuery,
  ) {
    return this.markup.annotations(t, p.mediaId, q);
  }

  @Contract(projectRoutes.annotate)
  annotate(
    @Tenant() t: TenantContext,
    @Input('params') p: MediaParams,
    @Input('body') body: SaveAnnotationInput,
  ) {
    return this.markup.annotate(t, p.mediaId, body);
  }

  @Contract(projectRoutes.comparisons)
  comparisons(@Tenant() t: TenantContext, @Input('params') p: Params) {
    return this.markup.comparisons(t, p.projectId);
  }

  @Contract(projectRoutes.createComparison)
  createComparison(@Tenant() t: TenantContext, @Input('body') body: CreateComparisonInput) {
    return this.markup.createComparison(t, body);
  }

  @Contract(projectRoutes.updateComparison)
  updateComparison(
    @Tenant() t: TenantContext,
    @Input('params') p: ComparisonParams,
    @Input('body') body: UpdateComparisonInput,
  ) {
    return this.markup.updateComparison(t, p.comparisonId, body);
  }

  @Contract(projectRoutes.archiveComparison)
  archiveComparison(
    @Tenant() t: TenantContext,
    @Input('params') p: ComparisonParams,
    @Input('body') body: { version: number },
  ) {
    return this.markup.archiveComparison(t, p.comparisonId, body.version);
  }

  @Contract(projectRoutes.feed)
  feed(@Tenant() t: TenantContext, @Input('query') q: MediaFeedQuery) {
    return this.library.feed(t, q);
  }

  @Contract(projectRoutes.bulkDownload)
  bulkDownload(@Tenant() t: TenantContext, @Input('body') body: BulkDownloadInput) {
    return this.library.bulkDownload(t, body);
  }

  @Contract(projectRoutes.bulk)
  bulk(@Tenant() t: TenantContext, @Input('body') body: BulkActionInput) {
    return this.library.bulk(t, body);
  }

  @Contract(projectRoutes.albums)
  albums(@Tenant() t: TenantContext, @Input('params') p: Params) {
    return this.library.albums(t, p.projectId);
  }

  @Contract(projectRoutes.createAlbum)
  createAlbum(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: CreateAlbumInput,
  ) {
    return this.library.createAlbum(t, p.projectId, body);
  }

  @Contract(projectRoutes.updateAlbum)
  updateAlbum(
    @Tenant() t: TenantContext,
    @Input('params') p: AlbumParams,
    @Input('body') body: UpdateAlbumInput,
  ) {
    return this.library.updateAlbum(t, p.albumId, body);
  }

  @Contract(projectRoutes.archiveAlbum)
  archiveAlbum(
    @Tenant() t: TenantContext,
    @Input('params') p: AlbumParams,
    @Input('body') body: { version: number },
  ) {
    return this.library.archiveAlbum(t, p.albumId, body.version);
  }
}
