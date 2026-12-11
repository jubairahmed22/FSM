import { Inject, Injectable } from '@nestjs/common';
import type {
  AnnotationHistory,
  AnnotationObject,
  AnnotationQuery,
  AnnotationRevision,
  Comparison,
  CreateComparisonInput,
  SaveAnnotationInput,
  UpdateComparisonInput,
} from '@fsm/contracts';
import { mediaObjectKey, redactionRegions, uncoversRedaction } from '@fsm/domain';
import {
  and,
  asc,
  desc,
  enqueueOutboxEvent,
  eq,
  inArray,
  isNull,
  mediaAnnotationRevisions,
  mediaAssets,
  mediaComparisons,
  mediaRedactions,
  sql,
  users,
  workProjects,
  type MediaAnnotationRevision,
  type MediaComparison,
  type MediaRedaction,
  type Transaction,
} from '@fsm/database';
import { ApiError, RequestValidationError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { ProjectsService } from './projects.service.js';

const comparisonNotFound = () =>
  new ApiError(404, 'comparison_not_found', 'Before/after pair not found.');
const invalid = (path: string, code: string, message: string) =>
  new RequestValidationError([{ path, code, message }]);

/**
 * Markup (VIS-009) and before/after pairs (VIS-007), PRD v1.1 C.5.3–C.5.4. Markup is an
 * append-only series of vector revisions over an untouched original; pairs join two photos of
 * one project and carry the approval that customer-facing exports respect.
 */
@Injectable()
export class MarkupService {
  constructor(@Inject(ProjectsService) private readonly projects: ProjectsService) {}

  // ---- Markup ----------------------------------------------------------------------------------

  private async names(tx: Transaction, ids: string[]) {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map<string, string>();
    const rows = await tx
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(inArray(users.id, unique));
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  private async latest(tx: Transaction, tenant: TenantContext, assetId: string) {
    const [row] = await tx
      .select()
      .from(mediaAnnotationRevisions)
      .where(
        and(
          eq(mediaAnnotationRevisions.organizationId, tenant.organizationId),
          eq(mediaAnnotationRevisions.assetId, assetId),
        ),
      )
      .orderBy(desc(mediaAnnotationRevisions.revision))
      .limit(1);
    return row;
  }

  private async redaction(tx: Transaction, tenant: TenantContext, r: MediaAnnotationRevision) {
    const [row] = await tx
      .select()
      .from(mediaRedactions)
      .where(
        and(
          eq(mediaRedactions.organizationId, tenant.organizationId),
          eq(mediaRedactions.assetId, r.assetId),
          eq(mediaRedactions.revision, r.revision),
        ),
      );
    return row ?? null;
  }

  private revision(
    r: MediaAnnotationRevision,
    names: Map<string, string>,
    redaction: MediaRedaction | null,
  ): AnnotationRevision {
    return {
      mediaId: r.assetId,
      revision: r.revision,
      objects: r.objects as AnnotationObject[],
      shareable: r.shareable,
      redaction: redaction ? { status: redaction.status, regions: redaction.regions.length } : null,
      author: { id: r.authorUserId, name: names.get(r.authorUserId) ?? '' },
      createdAt: r.createdAt.toISOString(),
    };
  }

  annotations(
    tenant: TenantContext,
    mediaId: string,
    query: AnnotationQuery,
  ): Promise<AnnotationHistory> {
    return this.projects.tx(tenant, async (tx) => {
      await this.projects.asset(tx, tenant, mediaId);
      const rows = await tx
        .select()
        .from(mediaAnnotationRevisions)
        .where(
          and(
            eq(mediaAnnotationRevisions.organizationId, tenant.organizationId),
            eq(mediaAnnotationRevisions.assetId, mediaId),
          ),
        )
        .orderBy(desc(mediaAnnotationRevisions.revision));
      const selected = query.revision ? rows.find((r) => r.revision === query.revision) : rows[0];
      if (query.revision && !selected) {
        throw new ApiError(404, 'revision_not_found', 'That markup revision does not exist.');
      }
      const names = await this.names(
        tx,
        rows.map((r) => r.authorUserId),
      );
      return {
        revisions: rows.map((r) => ({
          revision: r.revision,
          author: { id: r.authorUserId, name: names.get(r.authorUserId) ?? '' },
          createdAt: r.createdAt.toISOString(),
        })),
        selected: selected
          ? this.revision(selected, names, await this.redaction(tx, tenant, selected))
          : null,
      };
    });
  }

  annotate(
    tenant: TenantContext,
    mediaId: string,
    input: SaveAnnotationInput,
  ): Promise<AnnotationRevision> {
    return this.projects.tx(tenant, async (tx) => {
      // The row lock serializes revisions of one photo.
      const asset = await this.projects.asset(tx, tenant, mediaId, true);
      if (!this.projects.canEdit(tenant, asset)) {
        throw new ApiError(403, 'forbidden', 'You can only mark up your own uploads.');
      }
      if (asset.archivedAt) throw new ApiError(409, 'media_archived', 'This photo is archived.');
      if (asset.kind !== 'photo' || asset.status !== 'ready') {
        throw new ApiError(409, 'not_annotatable', 'Only checked photos can be marked up.');
      }
      const current = await this.latest(tx, tenant, mediaId);
      if ((current?.revision ?? null) !== input.baseRevision) {
        throw new ApiError(
          409,
          'annotation_conflict',
          'Someone else saved markup on this photo while you were drawing. Reload to see it.',
        );
      }
      // Sharing markup with customers is an export decision (C.9).
      if (
        input.shareable !== (current?.shareable ?? false) &&
        !tenant.permissions.has('media.manage')
      ) {
        throw new ApiError(403, 'forbidden', 'You cannot change whether customers see markup.');
      }
      // Blurring more only hides more; showing customers a blurred area again is also an export
      // decision (VIS-009).
      const regions = redactionRegions(input.objects);
      if (
        uncoversRedaction(redactionRegions(current?.objects as AnnotationObject[]), regions) &&
        !tenant.permissions.has('media.manage')
      ) {
        throw new ApiError(
          403,
          'forbidden',
          'You can add blur but not remove, move or shrink it. Ask someone who manages photos.',
        );
      }
      const [row] = await tx
        .insert(mediaAnnotationRevisions)
        .values({
          organizationId: tenant.organizationId,
          assetId: mediaId,
          revision: (current?.revision ?? 0) + 1,
          objects: input.objects,
          shareable: input.shareable,
          authorUserId: tenant.userId,
        })
        .returning();
      let redaction: MediaRedaction | undefined;
      if (regions.length > 0) {
        // The worker makes the blurred copy that customer-facing exports use (C.10).
        [redaction] = await tx
          .insert(mediaRedactions)
          .values({
            organizationId: tenant.organizationId,
            assetId: mediaId,
            revision: row!.revision,
            regions,
            objectKey: mediaObjectKey(
              tenant.organizationId,
              mediaId,
              `redacted-r${row!.revision}.webp`,
            ),
          })
          .returning();
        await enqueueOutboxEvent(tx, {
          organizationId: tenant.organizationId,
          eventType: 'media.redaction_requested',
          aggregateType: 'media',
          aggregateId: mediaId,
          payload: { mediaId, revision: row!.revision },
        });
      }
      await this.projects.audit(
        tx,
        tenant,
        'media.annotated',
        { type: 'media', id: mediaId },
        {
          projectId: asset.projectId,
          fileName: asset.originalFilename,
          revision: row!.revision,
          shapes: input.objects.length,
          ...(regions.length > 0 ? { blurredAreas: regions.length } : {}),
        },
      );
      return this.revision(row!, await this.names(tx, [tenant.userId]), redaction ?? null);
    });
  }

  // ---- Before and after ------------------------------------------------------------------------

  private canEdit(tenant: TenantContext, c: MediaComparison) {
    return tenant.permissions.has('media.manage') || c.createdByUserId === tenant.userId;
  }

  private async present(
    tx: Transaction,
    tenant: TenantContext,
    rows: MediaComparison[],
  ): Promise<Comparison[]> {
    if (rows.length === 0) return [];
    const assetIds = rows.flatMap((r) => [r.beforeAssetId, r.afterAssetId]);
    const assets = await tx
      .select()
      .from(mediaAssets)
      .where(
        and(
          eq(mediaAssets.organizationId, tenant.organizationId),
          inArray(mediaAssets.id, assetIds),
        ),
      );
    const media = await this.projects.present(tx, tenant, assets);
    const names = await this.names(
      tx,
      rows.map((r) => r.createdByUserId),
    );
    return rows.map((r) => ({
      id: r.id,
      projectId: r.projectId,
      title: r.title,
      caption: r.caption,
      before: media.find((m) => m.id === r.beforeAssetId)!,
      after: media.find((m) => m.id === r.afterAssetId)!,
      position: r.position,
      customerVisible: r.customerVisible,
      createdBy: { id: r.createdByUserId, name: names.get(r.createdByUserId) ?? '' },
      createdAt: r.createdAt.toISOString(),
      archivedAt: r.archivedAt?.toISOString() ?? null,
      canEdit: this.canEdit(tenant, r),
      version: r.version,
    }));
  }

  /** Both photos must be live photos of the project, and different. */
  private async checkPair(
    tx: Transaction,
    tenant: TenantContext,
    projectId: string,
    beforeId: string,
    afterId: string,
  ) {
    if (beforeId === afterId) {
      throw invalid('body.afterId', 'same_photo', 'Choose a different photo for After');
    }
    const rows = await tx
      .select({ id: mediaAssets.id })
      .from(mediaAssets)
      .where(
        and(
          eq(mediaAssets.organizationId, tenant.organizationId),
          eq(mediaAssets.projectId, projectId),
          inArray(mediaAssets.id, [beforeId, afterId]),
          eq(mediaAssets.kind, 'photo'),
          inArray(mediaAssets.status, ['processing', 'ready']),
          isNull(mediaAssets.archivedAt),
        ),
      );
    for (const [id, path] of [
      [beforeId, 'body.beforeId'],
      [afterId, 'body.afterId'],
    ] as const) {
      if (!rows.some((r) => r.id === id)) {
        throw invalid(path, 'invalid_media', 'Choose a photo in this project');
      }
    }
  }

  private async comparison(tx: Transaction, tenant: TenantContext, id: string) {
    const [row] = await tx
      .select({ comparison: mediaComparisons })
      .from(mediaComparisons)
      .innerJoin(workProjects, eq(workProjects.id, mediaComparisons.projectId))
      .where(
        and(
          eq(mediaComparisons.organizationId, tenant.organizationId),
          eq(mediaComparisons.id, id),
          this.projects.visibility(tenant),
        ),
      )
      .for('update', { of: mediaComparisons });
    if (!row) throw comparisonNotFound();
    return row.comparison;
  }

  private async one(tx: Transaction, tenant: TenantContext, id: string) {
    const [row] = await tx
      .select()
      .from(mediaComparisons)
      .where(
        and(
          eq(mediaComparisons.organizationId, tenant.organizationId),
          eq(mediaComparisons.id, id),
        ),
      );
    return (await this.present(tx, tenant, [row!]))[0]!;
  }

  comparisons(tenant: TenantContext, projectId: string): Promise<{ data: Comparison[] }> {
    return this.projects.tx(tenant, async (tx) => {
      await this.projects.project(tx, tenant, projectId);
      const rows = await tx
        .select()
        .from(mediaComparisons)
        .where(
          and(
            eq(mediaComparisons.organizationId, tenant.organizationId),
            eq(mediaComparisons.projectId, projectId),
            isNull(mediaComparisons.archivedAt),
          ),
        )
        .orderBy(asc(mediaComparisons.position), asc(mediaComparisons.id));
      return { data: await this.present(tx, tenant, rows) };
    });
  }

  createComparison(tenant: TenantContext, input: CreateComparisonInput): Promise<Comparison> {
    return this.projects.tx(tenant, async (tx) => {
      let project;
      try {
        project = await this.projects.project(tx, tenant, input.projectId, true);
      } catch {
        throw invalid('body.projectId', 'invalid_project', 'Choose a project');
      }
      if (project.archivedAt) {
        throw new ApiError(409, 'project_archived', 'This project is archived. Restore it first.');
      }
      await this.checkPair(tx, tenant, project.id, input.beforeId, input.afterId);
      const [{ next }] = (await tx
        .select({ next: sql<number>`coalesce(max(${mediaComparisons.position}), 0)::int + 1` })
        .from(mediaComparisons)
        .where(
          and(
            eq(mediaComparisons.organizationId, tenant.organizationId),
            eq(mediaComparisons.projectId, project.id),
          ),
        )) as [{ next: number }];
      const [row] = await tx
        .insert(mediaComparisons)
        .values({
          organizationId: tenant.organizationId,
          projectId: project.id,
          title: input.title,
          caption: input.caption,
          beforeAssetId: input.beforeId,
          afterAssetId: input.afterId,
          position: next,
          createdByUserId: tenant.userId,
        })
        .returning({ id: mediaComparisons.id });
      await this.projects.audit(
        tx,
        tenant,
        'comparison.created',
        { type: 'comparison', id: row!.id },
        { projectId: project.id, title: input.title },
      );
      return this.one(tx, tenant, row!.id);
    });
  }

  updateComparison(
    tenant: TenantContext,
    id: string,
    input: UpdateComparisonInput,
  ): Promise<Comparison> {
    return this.projects.tx(tenant, async (tx) => {
      const before = await this.comparison(tx, tenant, id);
      if (!this.canEdit(tenant, before)) {
        throw new ApiError(403, 'forbidden', 'You can only edit pairs you made.');
      }
      if (before.version !== input.version) {
        throw new ApiError(
          409,
          'edit_conflict',
          'Someone else changed this pair while you were editing. Reload to see their changes.',
        );
      }
      if (before.archivedAt) {
        throw new ApiError(409, 'comparison_archived', 'This pair is archived.');
      }
      const changes: Partial<MediaComparison> = {};
      if (input.title !== undefined && input.title !== before.title) changes.title = input.title;
      if (input.caption !== undefined && input.caption !== before.caption) {
        changes.caption = input.caption;
      }
      if (input.beforeId !== undefined && input.beforeId !== before.beforeAssetId) {
        changes.beforeAssetId = input.beforeId;
      }
      if (input.afterId !== undefined && input.afterId !== before.afterAssetId) {
        changes.afterAssetId = input.afterId;
      }
      if (input.customerVisible !== undefined && input.customerVisible !== before.customerVisible) {
        if (!tenant.permissions.has('media.manage')) {
          throw new ApiError(403, 'forbidden', 'You cannot approve pairs for customers.');
        }
        changes.customerVisible = input.customerVisible;
      }
      if (changes.beforeAssetId || changes.afterAssetId) {
        await this.checkPair(
          tx,
          tenant,
          before.projectId,
          changes.beforeAssetId ?? before.beforeAssetId,
          changes.afterAssetId ?? before.afterAssetId,
        );
      }
      const changed = Object.keys(changes);
      if (changed.length > 0) {
        await tx
          .update(mediaComparisons)
          .set({ ...changes, version: before.version + 1 })
          .where(
            and(
              eq(mediaComparisons.organizationId, tenant.organizationId),
              eq(mediaComparisons.id, id),
            ),
          );
        await this.projects.audit(
          tx,
          tenant,
          'comparison.updated',
          { type: 'comparison', id },
          { projectId: before.projectId, title: changes.title ?? before.title, changed },
        );
      }
      return this.one(tx, tenant, id);
    });
  }

  archiveComparison(tenant: TenantContext, id: string, version: number): Promise<Comparison> {
    return this.projects.tx(tenant, async (tx) => {
      const before = await this.comparison(tx, tenant, id);
      if (!this.canEdit(tenant, before)) {
        throw new ApiError(403, 'forbidden', 'You can only archive pairs you made.');
      }
      if (before.version !== version) {
        throw new ApiError(409, 'edit_conflict', 'This pair changed. Reload to see the changes.');
      }
      if (!before.archivedAt) {
        await tx
          .update(mediaComparisons)
          .set({ archivedAt: sql`now()`, version: version + 1 })
          .where(
            and(
              eq(mediaComparisons.organizationId, tenant.organizationId),
              eq(mediaComparisons.id, id),
            ),
          );
        await this.projects.audit(
          tx,
          tenant,
          'comparison.archived',
          { type: 'comparison', id },
          { projectId: before.projectId, title: before.title },
        );
      }
      return this.one(tx, tenant, id);
    });
  }
}
