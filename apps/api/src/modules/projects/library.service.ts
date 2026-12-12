import { Inject, Injectable } from '@nestjs/common';
import type {
  Album,
  BulkActionInput,
  BulkDownloadInput,
  BulkDownloadResult,
  BulkResult,
  CreateAlbumInput,
  FeedItem,
  MediaFeedQuery,
  UpdateAlbumInput,
} from '@fsm/contracts';
import {
  and,
  asc,
  customers,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  mediaAlbumItems,
  mediaAlbums,
  mediaAssets,
  organizations,
  sql,
  users,
  workProjects,
  type MediaAlbum,
  type SQL,
  type Transaction,
} from '@fsm/database';
import { ApiError, RequestValidationError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { projectScope, ProjectsService } from './projects.service.js';

const albumNotFound = () => new ApiError(404, 'album_not_found', 'Album not found.');
const invalid = (path: string, code: string, message: string) =>
  new RequestValidationError([{ path, code, message }]);

/**
 * The media library beyond one project (PRD v1.1 C.5.5, VIS-013): the company feed, albums and
 * bulk actions. Every bulk item is authorized on its own, inside its own savepoint, and audited
 * with the same events as the single-item action.
 */
@Injectable()
export class LibraryService {
  constructor(@Inject(ProjectsService) private readonly projects: ProjectsService) {}

  // ---- Company feed ----------------------------------------------------------------------------

  feed(
    tenant: TenantContext,
    query: MediaFeedQuery,
  ): Promise<{ data: FeedItem[]; nextCursor: string | null }> {
    return this.projects.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const conditions: (SQL | undefined)[] = [
        eq(mediaAssets.organizationId, org),
        inArray(mediaAssets.status, ['processing', 'ready']),
        isNull(mediaAssets.archivedAt),
        this.projects.visibility(tenant),
        ...this.projects.mediaFilters(query),
        ...projectScope(query),
      ];
      if (query.projectId) conditions.push(eq(mediaAssets.projectId, query.projectId));
      if (query.customerId) conditions.push(eq(workProjects.customerId, query.customerId));
      if (query.uploadedBy) conditions.push(eq(mediaAssets.uploadedByUserId, query.uploadedBy));
      if (query.from || query.to) {
        const [{ timezone }] = (await tx
          .select({ timezone: organizations.timezone })
          .from(organizations)
          .where(eq(organizations.id, org))) as [{ timezone: string }];
        // Days are the organization's local days.
        if (query.from) {
          conditions.push(
            sql`${mediaAssets.uploadedAt} >= (${query.from}::date)::timestamp at time zone ${timezone}`,
          );
        }
        if (query.to) {
          conditions.push(
            sql`${mediaAssets.uploadedAt} < (${query.to}::date + 1)::timestamp at time zone ${timezone}`,
          );
        }
      }
      if (query.cursor) {
        if (!/^[0-9a-f-]{36}$/.test(query.cursor)) {
          throw invalid('query.cursor', 'invalid_cursor', 'Invalid cursor');
        }
        conditions.push(lt(mediaAssets.id, query.cursor));
      }
      const rows = await tx
        .select({
          asset: mediaAssets,
          projectName: workProjects.name,
          customerId: workProjects.customerId,
          customerName: customers.displayName,
        })
        .from(mediaAssets)
        .innerJoin(
          workProjects,
          and(
            eq(workProjects.organizationId, mediaAssets.organizationId),
            eq(workProjects.id, mediaAssets.projectId),
          ),
        )
        .innerJoin(
          customers,
          and(
            eq(customers.organizationId, workProjects.organizationId),
            eq(customers.id, workProjects.customerId),
          ),
        )
        .where(and(...conditions))
        .orderBy(desc(mediaAssets.id))
        .limit(query.limit + 1);
      const page = rows.slice(0, query.limit);
      const media = await this.projects.present(
        tx,
        tenant,
        page.map((r) => r.asset),
      );
      return {
        data: media.map((m, i) => ({
          ...m,
          project: {
            id: m.projectId,
            name: page[i]!.projectName,
            customer: { id: page[i]!.customerId, name: page[i]!.customerName },
          },
        })),
        nextCursor: rows.length > query.limit ? page.at(-1)!.asset.id : null,
      };
    });
  }

  // ---- Albums ----------------------------------------------------------------------------------

  private canEditAlbum(tenant: TenantContext, album: MediaAlbum) {
    return tenant.permissions.has('media.manage') || album.createdByUserId === tenant.userId;
  }

  private async presentAlbums(
    tx: Transaction,
    tenant: TenantContext,
    albums: MediaAlbum[],
  ): Promise<Album[]> {
    if (albums.length === 0) return [];
    const org = tenant.organizationId;
    const ids = albums.map((a) => a.id);
    const stats = await tx
      .select({
        albumId: mediaAlbumItems.albumId,
        n: sql<number>`count(*)::int`,
        cover: sql<string | null>`(array_agg(mv.object_key order by "media_assets"."id" desc)
          filter (where mv.object_key is not null))[1]`,
      })
      .from(mediaAlbumItems)
      .innerJoin(
        mediaAssets,
        and(
          eq(mediaAssets.organizationId, mediaAlbumItems.organizationId),
          eq(mediaAssets.id, mediaAlbumItems.assetId),
        ),
      )
      .leftJoin(
        sql`media_variants mv`,
        sql`mv.organization_id = ${mediaAssets.organizationId} and mv.asset_id = ${mediaAssets.id}
          and mv.purpose = 'thumbnail'`,
      )
      .where(
        and(
          eq(mediaAlbumItems.organizationId, org),
          inArray(mediaAlbumItems.albumId, ids),
          isNull(mediaAssets.archivedAt),
          inArray(mediaAssets.status, ['processing', 'ready']),
        ),
      )
      .groupBy(mediaAlbumItems.albumId);
    const creators = await tx
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, [...new Set(albums.map((a) => a.createdByUserId))]));
    return Promise.all(
      albums.map(async (a) => {
        const stat = stats.find((s) => s.albumId === a.id);
        return {
          id: a.id,
          projectId: a.projectId,
          name: a.name,
          description: a.description,
          itemCount: stat?.n ?? 0,
          coverUrl: stat?.cover ? await this.projects.signView(stat.cover) : null,
          createdBy: {
            id: a.createdByUserId,
            name: creators.find((c) => c.id === a.createdByUserId)?.name ?? '',
          },
          archivedAt: a.archivedAt?.toISOString() ?? null,
          canEdit: this.canEditAlbum(tenant, a),
          updatedAt: a.updatedAt.toISOString(),
          version: a.version,
        };
      }),
    );
  }

  /** An album in a project the caller can see, locked for update. */
  private async album(tx: Transaction, tenant: TenantContext, id: string) {
    const [row] = await tx
      .select({ album: mediaAlbums })
      .from(mediaAlbums)
      .innerJoin(workProjects, eq(workProjects.id, mediaAlbums.projectId))
      .where(
        and(
          eq(mediaAlbums.organizationId, tenant.organizationId),
          eq(mediaAlbums.id, id),
          this.projects.visibility(tenant),
        ),
      )
      .for('update', { of: mediaAlbums });
    if (!row) throw albumNotFound();
    return row.album;
  }

  private async oneAlbum(tx: Transaction, tenant: TenantContext, id: string) {
    const [row] = await tx
      .select()
      .from(mediaAlbums)
      .where(and(eq(mediaAlbums.organizationId, tenant.organizationId), eq(mediaAlbums.id, id)));
    return (await this.presentAlbums(tx, tenant, [row!]))[0]!;
  }

  albums(tenant: TenantContext, projectId: string): Promise<{ data: Album[] }> {
    return this.projects.tx(tenant, async (tx) => {
      await this.projects.project(tx, tenant, projectId);
      const rows = await tx
        .select()
        .from(mediaAlbums)
        .where(
          and(
            eq(mediaAlbums.organizationId, tenant.organizationId),
            eq(mediaAlbums.projectId, projectId),
            isNull(mediaAlbums.archivedAt),
          ),
        )
        .orderBy(asc(mediaAlbums.name), asc(mediaAlbums.id));
      return { data: await this.presentAlbums(tx, tenant, rows) };
    });
  }

  createAlbum(tenant: TenantContext, projectId: string, input: CreateAlbumInput): Promise<Album> {
    return this.projects.tx(tenant, async (tx) => {
      const project = await this.projects.project(tx, tenant, projectId);
      if (project.archivedAt) {
        throw new ApiError(409, 'project_archived', 'This project is archived. Restore it first.');
      }
      const [row] = await tx
        .insert(mediaAlbums)
        .values({
          organizationId: tenant.organizationId,
          projectId,
          name: input.name,
          description: input.description,
          createdByUserId: tenant.userId,
        })
        .returning({ id: mediaAlbums.id });
      await this.projects.audit(
        tx,
        tenant,
        'album.created',
        { type: 'album', id: row!.id },
        { projectId, name: input.name },
      );
      return this.oneAlbum(tx, tenant, row!.id);
    });
  }

  private editable(tenant: TenantContext, album: MediaAlbum, version: number) {
    if (!this.canEditAlbum(tenant, album)) {
      throw new ApiError(403, 'forbidden', 'You can only change albums you made.');
    }
    if (album.version !== version) {
      throw new ApiError(409, 'edit_conflict', 'This album changed. Reload to see the changes.');
    }
  }

  updateAlbum(tenant: TenantContext, id: string, input: UpdateAlbumInput): Promise<Album> {
    return this.projects.tx(tenant, async (tx) => {
      const album = await this.album(tx, tenant, id);
      this.editable(tenant, album, input.version);
      if (album.archivedAt) throw new ApiError(409, 'album_archived', 'This album is archived.');
      const { version, ...changes } = input;
      const changed = Object.keys(changes).filter(
        (k) =>
          changes[k as keyof typeof changes] !== undefined &&
          changes[k as keyof typeof changes] !== album[k as keyof MediaAlbum],
      );
      if (changed.length > 0) {
        await tx
          .update(mediaAlbums)
          .set({ ...changes, version: version + 1 })
          .where(
            and(eq(mediaAlbums.organizationId, tenant.organizationId), eq(mediaAlbums.id, id)),
          );
        await this.projects.audit(
          tx,
          tenant,
          'album.updated',
          { type: 'album', id },
          { projectId: album.projectId, name: changes.name ?? album.name, changed },
        );
      }
      return this.oneAlbum(tx, tenant, id);
    });
  }

  archiveAlbum(tenant: TenantContext, id: string, version: number): Promise<Album> {
    return this.projects.tx(tenant, async (tx) => {
      const album = await this.album(tx, tenant, id);
      this.editable(tenant, album, version);
      if (!album.archivedAt) {
        await tx
          .update(mediaAlbums)
          .set({ archivedAt: sql`now()`, version: version + 1 })
          .where(
            and(eq(mediaAlbums.organizationId, tenant.organizationId), eq(mediaAlbums.id, id)),
          );
        await this.projects.audit(
          tx,
          tenant,
          'album.archived',
          { type: 'album', id },
          { projectId: album.projectId, name: album.name },
        );
      }
      return this.oneAlbum(tx, tenant, id);
    });
  }

  // ---- Bulk actions ----------------------------------------------------------------------------

  /** VIS-013: links to the originals of a selection, each authorized and audited on its own. */
  bulkDownload(tenant: TenantContext, input: BulkDownloadInput): Promise<BulkDownloadResult> {
    return this.projects.tx(tenant, async (tx) => {
      const files: BulkDownloadResult['files'] = [];
      const failed: BulkDownloadResult['failed'] = [];
      for (const id of [...new Set(input.mediaIds)]) {
        try {
          const file = await tx.transaction((sp) =>
            this.projects.downloadIn(sp, tenant, id, { bulk: true }),
          );
          files.push({ id, ...file });
        } catch (error) {
          if (!(error instanceof ApiError)) throw error;
          failed.push({ id, code: error.code, message: error.detail ?? error.code });
        }
      }
      return { files, failed, expiresAt: this.projects.downloadExpiry() };
    });
  }

  bulk(tenant: TenantContext, input: BulkActionInput): Promise<BulkResult> {
    return this.projects.tx(tenant, async (tx) => {
      // Actions that need a permission the route does not are refused as a whole.
      if (input.action === 'move' && !tenant.permissions.has('project.manage')) {
        throw new ApiError(403, 'forbidden', 'Moving needs permission to manage projects.');
      }
      if (input.action === 'archive' && !tenant.permissions.has('media.delete')) {
        throw new ApiError(403, 'forbidden', 'Archiving needs permission to delete media.');
      }
      let album: MediaAlbum | undefined;
      if (input.action === 'add_to_album' || input.action === 'remove_from_album') {
        album = await this.album(tx, tenant, input.albumId);
        if (album.archivedAt) throw new ApiError(409, 'album_archived', 'This album is archived.');
      }
      if (input.action === 'move') {
        let target;
        try {
          target = await this.projects.project(tx, tenant, input.projectId);
        } catch {
          throw invalid('body.projectId', 'invalid_project', 'Choose another project');
        }
        if (target.archivedAt) {
          throw new ApiError(
            409,
            'project_archived',
            'That project is archived. Restore it first.',
          );
        }
      }

      const extra = { bulk: true };
      const succeeded: string[] = [];
      const failed: BulkResult['failed'] = [];
      for (const id of [...new Set(input.mediaIds)]) {
        try {
          // A savepoint per item: one refusal leaves the others applied.
          await tx.transaction(async (sp) => {
            switch (input.action) {
              case 'tag':
                return this.projects.tagIn(sp, tenant, id, { add: input.tags, remove: [] }, extra);
              case 'untag':
                return this.projects.tagIn(
                  sp,
                  tenant,
                  id,
                  { add: [], remove: [input.tagId] },
                  extra,
                );
              case 'move':
                return this.projects.moveIn(
                  sp,
                  tenant,
                  id,
                  { projectId: input.projectId, reason: input.reason },
                  extra,
                );
              case 'archive':
                return this.projects.archiveIn(sp, tenant, id, { reason: input.reason }, extra);
              case 'set_category':
                return this.setCategory(sp, tenant, id, input.category);
              case 'add_to_album':
                return this.addToAlbum(sp, tenant, album!, id);
              case 'remove_from_album':
                return this.removeFromAlbum(sp, tenant, album!, id);
            }
          });
          succeeded.push(id);
        } catch (error) {
          if (error instanceof ApiError) {
            failed.push({ id, code: error.code, message: error.detail ?? error.code });
          } else if (error instanceof RequestValidationError) {
            const issue = error.issues[0];
            failed.push({ id, code: issue?.code ?? 'invalid', message: issue?.message ?? '' });
          } else {
            throw error;
          }
        }
      }
      if (album && succeeded.length > 0) {
        await this.projects.audit(
          tx,
          tenant,
          input.action === 'add_to_album' ? 'album.items_added' : 'album.items_removed',
          { type: 'album', id: album.id },
          { projectId: album.projectId, name: album.name, count: succeeded.length, bulk: true },
        );
      }
      return { action: input.action, succeeded, failed };
    });
  }

  private async setCategory(
    tx: Transaction,
    tenant: TenantContext,
    id: string,
    category: Extract<BulkActionInput, { action: 'set_category' }>['category'],
  ) {
    const asset = await this.projects.asset(tx, tenant, id, true);
    if (!this.projects.canEdit(tenant, asset)) {
      throw new ApiError(403, 'forbidden', 'You can only edit your own uploads.');
    }
    if (asset.archivedAt) throw new ApiError(409, 'media_archived', 'This item is archived.');
    if (asset.category === category) return;
    await tx
      .update(mediaAssets)
      .set({ category, version: asset.version + 1 })
      .where(and(eq(mediaAssets.organizationId, tenant.organizationId), eq(mediaAssets.id, id)));
    await this.projects.audit(
      tx,
      tenant,
      'media.updated',
      { type: 'media', id },
      {
        projectId: asset.projectId,
        changed: ['category'],
        fileName: asset.originalFilename,
        bulk: true,
      },
    );
  }

  private async addToAlbum(tx: Transaction, tenant: TenantContext, album: MediaAlbum, id: string) {
    const asset = await this.projects.asset(tx, tenant, id);
    if (asset.projectId !== album.projectId) {
      throw new ApiError(409, 'other_project', 'This item belongs to another project.');
    }
    if (asset.archivedAt || (asset.status !== 'processing' && asset.status !== 'ready')) {
      throw new ApiError(409, 'media_unavailable', 'This item is archived or failed its checks.');
    }
    await tx
      .insert(mediaAlbumItems)
      .values({
        organizationId: tenant.organizationId,
        albumId: album.id,
        assetId: id,
        addedByUserId: tenant.userId,
      })
      .onConflictDoNothing();
  }

  private async removeFromAlbum(
    tx: Transaction,
    tenant: TenantContext,
    album: MediaAlbum,
    id: string,
  ) {
    await this.projects.asset(tx, tenant, id);
    const where = and(
      eq(mediaAlbumItems.organizationId, tenant.organizationId),
      eq(mediaAlbumItems.albumId, album.id),
      eq(mediaAlbumItems.assetId, id),
    );
    const [item] = await tx.select().from(mediaAlbumItems).where(where);
    if (!item) throw new ApiError(409, 'not_in_album', 'This item is not in the album.');
    if (!this.canEditAlbum(tenant, album) && item.addedByUserId !== tenant.userId) {
      throw new ApiError(403, 'forbidden', 'Only the album’s owner can remove items others added.');
    }
    await tx.delete(mediaAlbumItems).where(where);
  }
}
