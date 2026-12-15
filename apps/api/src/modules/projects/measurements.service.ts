import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type {
  ArchiveMeasurementInput,
  CreateMeasurementInput,
  Measurement,
  MeasurementListQuery,
  UpdateMeasurementInput,
} from '@fsm/contracts';
import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  isNull,
  mediaAssets,
  projectMeasurements,
  sql,
  users,
  type ProjectMeasurement,
  type Transaction,
} from '@fsm/database';
import { ApiError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { ProjectsService } from './projects.service.js';

const measurementNotFound = () =>
  new ApiError(404, 'measurement_not_found', 'This measurement does not exist.');

/**
 * VIS-028 project measurements. Values are entered by hand or copied from a scanning app; each
 * keeps its method and, for sensor methods, the device. People who can upload record them; the
 * person who recorded one or a media manager corrects or archives it. Every change is audited on
 * the project.
 */
@Injectable()
export class MeasurementsService {
  constructor(@Inject(ProjectsService) private readonly projects: ProjectsService) {}

  list(tenant: TenantContext, projectId: string, query: MeasurementListQuery) {
    return this.projects.tx(tenant, async (tx) => {
      await this.projects.project(tx, tenant, projectId);
      const conditions = [
        eq(projectMeasurements.organizationId, tenant.organizationId),
        eq(projectMeasurements.projectId, projectId),
      ];
      if (query.state === 'active') conditions.push(isNull(projectMeasurements.archivedAt));
      if (query.state === 'archived') conditions.push(isNotNull(projectMeasurements.archivedAt));
      const rows = await tx
        .select()
        .from(projectMeasurements)
        .where(and(...conditions))
        .orderBy(asc(projectMeasurements.id));
      return { data: await this.present(tx, rows) };
    });
  }

  create(
    tenant: TenantContext,
    projectId: string,
    input: CreateMeasurementInput,
  ): Promise<Measurement> {
    return this.projects.tx(tenant, async (tx) => {
      const project = await this.projects.project(tx, tenant, projectId, true);
      if (project.archivedAt) {
        throw new ApiError(409, 'project_archived', 'This project is archived. Restore it first.');
      }
      await this.checkSource(tx, tenant, projectId, input.sourceMediaId);
      const [row] = (await tx
        .insert(projectMeasurements)
        .values({
          id: randomUUID(),
          organizationId: tenant.organizationId,
          projectId,
          ...this.fields(input),
          createdByUserId: tenant.userId,
        })
        .returning()) as [ProjectMeasurement];
      await this.projects.audit(
        tx,
        tenant,
        'project.measurement_recorded',
        { type: 'project', id: projectId },
        this.auditDetails(row),
      );
      return (await this.present(tx, [row]))[0]!;
    });
  }

  update(tenant: TenantContext, id: string, input: UpdateMeasurementInput): Promise<Measurement> {
    return this.projects.tx(tenant, async (tx) => {
      const row = await this.editable(tx, tenant, id, input.version);
      if (row.archivedAt) {
        throw new ApiError(409, 'measurement_archived', 'Restore this measurement to edit it.');
      }
      await this.checkSource(tx, tenant, row.projectId, input.sourceMediaId);
      const [updated] = (await tx
        .update(projectMeasurements)
        .set({ ...this.fields(input), updatedByUserId: tenant.userId, version: row.version + 1 })
        .where(eq(projectMeasurements.id, row.id))
        .returning()) as [ProjectMeasurement];
      await this.projects.audit(
        tx,
        tenant,
        'project.measurement_updated',
        { type: 'project', id: row.projectId },
        { ...this.auditDetails(updated), previous: this.auditDetails(row) },
      );
      return (await this.present(tx, [updated]))[0]!;
    });
  }

  archive(tenant: TenantContext, id: string, input: ArchiveMeasurementInput): Promise<Measurement> {
    return this.projects.tx(tenant, async (tx) => {
      const row = await this.editable(tx, tenant, id, input.version);
      if (!!row.archivedAt === input.archived) return (await this.present(tx, [row]))[0]!;
      const [updated] = (await tx
        .update(projectMeasurements)
        .set(
          input.archived
            ? { archivedAt: sql`now()`, archivedByUserId: tenant.userId, version: row.version + 1 }
            : { archivedAt: null, archivedByUserId: null, version: row.version + 1 },
        )
        .where(eq(projectMeasurements.id, row.id))
        .returning()) as [ProjectMeasurement];
      await this.projects.audit(
        tx,
        tenant,
        input.archived ? 'project.measurement_archived' : 'project.measurement_restored',
        { type: 'project', id: row.projectId },
        this.auditDetails(row),
      );
      return (await this.present(tx, [updated]))[0]!;
    });
  }

  private fields(input: CreateMeasurementInput) {
    return {
      label: input.label,
      value: input.value,
      unit: input.unit,
      method: input.method,
      device: input.device,
      note: input.note,
      sourceMediaId: input.sourceMediaId,
    };
  }

  private auditDetails(row: ProjectMeasurement) {
    return {
      measurementId: row.id,
      label: row.label,
      value: row.value,
      unit: row.unit,
      method: row.method,
      device: row.device,
    };
  }

  /** A measurement on a project the caller can see, locked, that they may change. */
  private async editable(tx: Transaction, tenant: TenantContext, id: string, version: number) {
    const [row] = await tx
      .select()
      .from(projectMeasurements)
      .where(
        and(
          eq(projectMeasurements.organizationId, tenant.organizationId),
          eq(projectMeasurements.id, id),
        ),
      )
      .for('update');
    if (!row) throw measurementNotFound();
    const project = await this.projects.project(tx, tenant, row.projectId).catch(() => {
      throw measurementNotFound();
    });
    if (project.archivedAt) {
      throw new ApiError(409, 'project_archived', 'This project is archived. Restore it first.');
    }
    const allowed = tenant.permissions.has('media.manage') || row.createdByUserId === tenant.userId;
    if (!allowed) {
      throw new ApiError(
        403,
        'forbidden',
        'Only the person who recorded this measurement or a media manager can change it.',
      );
    }
    if (row.version !== version) {
      throw new ApiError(
        409,
        'version_conflict',
        'Someone else changed this measurement while you were editing. Reload to see it.',
      );
    }
    return row;
  }

  /** The linked source must be a live file in the same project. */
  private async checkSource(
    tx: Transaction,
    tenant: TenantContext,
    projectId: string,
    mediaId: string | null,
  ) {
    if (!mediaId) return;
    const [asset] = await tx
      .select({ id: mediaAssets.id })
      .from(mediaAssets)
      .where(
        and(
          eq(mediaAssets.organizationId, tenant.organizationId),
          eq(mediaAssets.id, mediaId),
          eq(mediaAssets.projectId, projectId),
          isNull(mediaAssets.archivedAt),
          inArray(mediaAssets.status, ['processing', 'ready']),
        ),
      );
    if (!asset) {
      throw new ApiError(
        409,
        'source_not_in_project',
        'Choose a file that is in this project and not archived.',
      );
    }
  }

  private async present(tx: Transaction, rows: ProjectMeasurement[]): Promise<Measurement[]> {
    if (rows.length === 0) return [];
    const userIds = [
      ...new Set(rows.flatMap((r) => [r.createdByUserId, r.updatedByUserId ?? []].flat())),
    ];
    const names = new Map(
      (
        await tx
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, userIds))
      ).map((u) => [u.id, u.name]),
    );
    const mediaIds = rows.map((r) => r.sourceMediaId).filter((v): v is string => !!v);
    const files = new Map(
      mediaIds.length
        ? (
            await tx
              .select({ id: mediaAssets.id, name: mediaAssets.originalFilename })
              .from(mediaAssets)
              .where(
                and(
                  eq(mediaAssets.organizationId, rows[0]!.organizationId),
                  inArray(mediaAssets.id, mediaIds),
                ),
              )
          ).map((m) => [m.id, m.name])
        : [],
    );
    const person = (id: string) => ({ id, name: names.get(id) ?? '' });
    return rows.map((r) => ({
      id: r.id,
      projectId: r.projectId,
      label: r.label,
      value: r.value,
      unit: r.unit,
      method: r.method,
      device: r.device,
      note: r.note,
      source: r.sourceMediaId
        ? { id: r.sourceMediaId, name: files.get(r.sourceMediaId) ?? 'File' }
        : null,
      createdBy: person(r.createdByUserId),
      createdAt: r.createdAt.toISOString(),
      updatedBy: r.updatedByUserId ? person(r.updatedByUserId) : null,
      updatedAt: r.updatedAt.toISOString(),
      archived: r.archivedAt !== null,
      certifiedSurvey: false as const,
      version: r.version,
    }));
  }
}
