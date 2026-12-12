import { Inject, Injectable } from '@nestjs/common';
import type {
  ApplyTextScanInput,
  AssetDetail,
  TextScan,
  UpdateTextScanInput,
} from '@fsm/contracts';
import { TEXT_SCAN_FIELD_LABELS, normalizeScanText, textScanCandidates } from '@fsm/domain';
import {
  and,
  assets,
  enqueueOutboxEvent,
  eq,
  inArray,
  mediaTextScans,
  recordAuditEvent,
  serviceLocations,
  sql,
  users,
  workProjects,
  type MediaTextScan,
  type Transaction,
} from '@fsm/database';
import { ApiError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { AssetsService } from '../assets/assets.service.js';
import { ProjectsService } from './projects.service.js';

const scanNotFound = () =>
  new ApiError(404, 'text_scan_not_found', 'This photo has not been scanned for text.');

/**
 * Text scanning (VIS-008, PRD v1.1 C.5.5). A scan is requested by someone who can upload; the
 * worker reads the photo and stores the reading; people correct the text; and a model or serial
 * number is copied to equipment only by an explicit, confirmed, audited request.
 */
@Injectable()
export class TextScansService {
  constructor(
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(AssetsService) private readonly assetsService: AssetsService,
  ) {}

  private async row(tx: Transaction, tenant: TenantContext, mediaId: string, lock = false) {
    const query = tx
      .select()
      .from(mediaTextScans)
      .where(
        and(
          eq(mediaTextScans.organizationId, tenant.organizationId),
          eq(mediaTextScans.assetId, mediaId),
        ),
      );
    const [row] = lock ? await query.for('update') : await query;
    return row ?? null;
  }

  private async present(tx: Transaction, row: MediaTextScan): Promise<TextScan> {
    const ids = [row.requestedByUserId, row.editedByUserId].filter((v): v is string => !!v);
    const names = new Map(
      (
        await tx
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, ids))
      ).map((u) => [u.id, u.name]),
    );
    return {
      mediaId: row.assetId,
      status: row.status,
      text: row.text,
      edited: row.text !== null && row.rawText !== null && row.text !== row.rawText,
      confidence: row.confidence,
      candidates: row.text ? textScanCandidates(row.text) : [],
      failureReason: row.failureReason,
      requestedBy: { id: row.requestedByUserId, name: names.get(row.requestedByUserId) ?? '' },
      editedBy: row.editedByUserId
        ? { id: row.editedByUserId, name: names.get(row.editedByUserId) ?? '' }
        : null,
      editedAt: row.editedAt?.toISOString() ?? null,
      processedAt: row.processedAt?.toISOString() ?? null,
      version: row.version,
    };
  }

  get(tenant: TenantContext, mediaId: string): Promise<{ data: TextScan | null }> {
    return this.projects.tx(tenant, async (tx) => {
      await this.projects.asset(tx, tenant, mediaId);
      const row = await this.row(tx, tenant, mediaId);
      return { data: row ? await this.present(tx, row) : null };
    });
  }

  request(tenant: TenantContext, mediaId: string): Promise<TextScan> {
    return this.projects.tx(tenant, async (tx) => {
      const asset = await this.projects.asset(tx, tenant, mediaId, true);
      if (asset.archivedAt) throw new ApiError(409, 'media_archived', 'This photo is archived.');
      if (asset.kind !== 'photo' || asset.status !== 'ready') {
        throw new ApiError(409, 'not_scannable', 'Only checked photos can be scanned for text.');
      }
      const existing = await this.row(tx, tenant, mediaId, true);
      if (existing?.status === 'pending') {
        throw new ApiError(409, 'scan_in_progress', 'This photo is already being scanned.');
      }
      let row: MediaTextScan;
      if (existing) {
        [row] = (await tx
          .update(mediaTextScans)
          .set({
            status: 'pending',
            attempt: existing.attempt + 1,
            failureReason: null,
            requestedByUserId: tenant.userId,
            version: existing.version + 1,
          })
          .where(eq(mediaTextScans.id, existing.id))
          .returning()) as [MediaTextScan];
      } else {
        [row] = (await tx
          .insert(mediaTextScans)
          .values({
            organizationId: tenant.organizationId,
            assetId: mediaId,
            requestedByUserId: tenant.userId,
          })
          .returning()) as [MediaTextScan];
      }
      await enqueueOutboxEvent(tx, {
        organizationId: tenant.organizationId,
        eventType: 'media.text_scan_requested',
        aggregateType: 'media',
        aggregateId: mediaId,
        payload: { mediaId, attempt: row.attempt },
      });
      await this.projects.audit(
        tx,
        tenant,
        'media.text_scan_requested',
        { type: 'media', id: mediaId },
        { projectId: asset.projectId, fileName: asset.originalFilename, attempt: row.attempt },
      );
      return this.present(tx, row);
    });
  }

  update(tenant: TenantContext, mediaId: string, input: UpdateTextScanInput): Promise<TextScan> {
    return this.projects.tx(tenant, async (tx) => {
      const asset = await this.projects.asset(tx, tenant, mediaId);
      const row = await this.row(tx, tenant, mediaId, true);
      if (!row) throw scanNotFound();
      if (!this.projects.canEdit(tenant, asset)) {
        throw new ApiError(403, 'forbidden', 'You can only correct text on your own uploads.');
      }
      if (row.version !== input.version) {
        throw new ApiError(
          409,
          'version_conflict',
          'Someone else changed this text while you were editing. Reload to see it.',
        );
      }
      if (row.status !== 'ready') {
        throw new ApiError(409, 'scan_not_ready', 'Wait for the scan to finish first.');
      }
      const text = normalizeScanText(input.text);
      if (text === row.text) return this.present(tx, row);
      const [updated] = (await tx
        .update(mediaTextScans)
        .set({
          text,
          editedByUserId: tenant.userId,
          editedAt: sql`now()`,
          version: row.version + 1,
        })
        .where(eq(mediaTextScans.id, row.id))
        .returning()) as [MediaTextScan];
      await this.projects.audit(
        tx,
        tenant,
        'media.text_scan_edited',
        { type: 'media', id: mediaId },
        { projectId: asset.projectId, fileName: asset.originalFilename },
      );
      return this.present(tx, updated);
    });
  }

  async apply(
    tenant: TenantContext,
    mediaId: string,
    input: ApplyTextScanInput,
  ): Promise<AssetDetail> {
    await this.projects.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const media = await this.projects.asset(tx, tenant, mediaId);
      const scan = await this.row(tx, tenant, mediaId);
      if (!scan || scan.status !== 'ready') throw scanNotFound();
      const [project] = await tx
        .select({ customerId: workProjects.customerId })
        .from(workProjects)
        .where(and(eq(workProjects.organizationId, org), eq(workProjects.id, media.projectId)));
      const [equipment] = await tx
        .select({ asset: assets, customerId: serviceLocations.customerId })
        .from(assets)
        .innerJoin(
          serviceLocations,
          and(
            eq(serviceLocations.organizationId, assets.organizationId),
            eq(serviceLocations.id, assets.serviceLocationId),
          ),
        )
        .where(and(eq(assets.organizationId, org), eq(assets.id, input.assetId)))
        .for('update', { of: assets });
      // Only equipment of the photo's customer is offered; anything else reads as missing.
      if (!equipment || equipment.customerId !== project?.customerId) {
        throw new ApiError(404, 'asset_not_found', 'Equipment not found for this customer.');
      }
      if (equipment.asset.status === 'archived') {
        throw new ApiError(409, 'asset_archived', 'This equipment is archived.');
      }
      if (equipment.asset.version !== input.assetVersion) {
        throw new ApiError(
          409,
          'version_conflict',
          'Someone else changed this equipment. Reload to see it.',
        );
      }
      const before = equipment.asset[input.field];
      if (before === input.value) return;
      await tx
        .update(assets)
        .set({ [input.field]: input.value, version: equipment.asset.version + 1 })
        .where(and(eq(assets.organizationId, org), eq(assets.id, input.assetId)));
      await recordAuditEvent(tx, {
        organizationId: org,
        actor: { type: 'user', userId: tenant.userId },
        action: 'asset.updated',
        entityType: 'asset',
        entityId: input.assetId,
        request: currentRequestContext(),
        metadata: {
          fields: [input.field],
          source: 'text_scan',
          mediaId,
          projectId: media.projectId,
        },
      });
      await this.projects.audit(
        tx,
        tenant,
        'media.text_scan_applied',
        { type: 'media', id: mediaId },
        {
          projectId: media.projectId,
          fileName: media.originalFilename,
          assetId: input.assetId,
          assetName: equipment.asset.name,
          field: TEXT_SCAN_FIELD_LABELS[input.field],
        },
      );
    });
    return this.assetsService.get(tenant, input.assetId);
  }
}
