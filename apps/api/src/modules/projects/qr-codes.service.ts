import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ProjectQrState, QrResolution } from '@fsm/contracts';
import {
  and,
  eq,
  isNull,
  organizations,
  projectQrCodes,
  sql,
  users,
  type Transaction,
} from '@fsm/database';
import { ApiError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { APP_CONFIG, type AppConfig } from '../../config.js';
import { organizationCalendar } from '../scheduling/availability.js';
import { ProjectsService } from './projects.service.js';
import { renderQrLabel } from './qr-label.js';

const qrNotFound = () =>
  new ApiError(404, 'qr_not_found', 'This QR code does not open a project you can see.');
const qrRevoked = () =>
  new ApiError(404, 'qr_revoked', 'This QR code was turned off or replaced with a new one.');

/** VIS-026: revocable QR codes that open a project for signed-in members who can see it. */
@Injectable()
export class QrCodesService {
  constructor(
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  url(token: string) {
    return `${this.config.webOrigin}/q/${token}`;
  }

  private async live(tx: Transaction, org: string, projectId: string): Promise<ProjectQrState> {
    const [row] = await tx
      .select({ code: projectQrCodes, creatorName: users.name })
      .from(projectQrCodes)
      .leftJoin(users, eq(users.id, projectQrCodes.createdByUserId))
      .where(
        and(
          eq(projectQrCodes.organizationId, org),
          eq(projectQrCodes.projectId, projectId),
          isNull(projectQrCodes.revokedAt),
        ),
      );
    if (!row) return { qrCode: null };
    const { code } = row;
    return {
      qrCode: {
        token: code.token,
        url: this.url(code.token),
        createdAt: code.createdAt.toISOString(),
        createdBy:
          code.createdByUserId && row.creatorName
            ? { id: code.createdByUserId, name: row.creatorName }
            : null,
      },
    };
  }

  private async revokeLive(tx: Transaction, tenant: TenantContext, projectId: string) {
    const revoked = await tx
      .update(projectQrCodes)
      .set({ revokedAt: sql`now()`, revokedByUserId: tenant.userId })
      .where(
        and(
          eq(projectQrCodes.organizationId, tenant.organizationId),
          eq(projectQrCodes.projectId, projectId),
          isNull(projectQrCodes.revokedAt),
        ),
      )
      .returning({ id: projectQrCodes.id });
    return revoked.length > 0;
  }

  get(tenant: TenantContext, projectId: string): Promise<ProjectQrState> {
    return this.projects.tx(tenant, async (tx) => {
      await this.projects.project(tx, tenant, projectId);
      return this.live(tx, tenant.organizationId, projectId);
    });
  }

  create(tenant: TenantContext, projectId: string): Promise<ProjectQrState> {
    return this.projects.tx(tenant, async (tx) => {
      const project = await this.projects.project(tx, tenant, projectId, true);
      if (project.archivedAt) {
        throw new ApiError(
          409,
          'project_archived',
          'Restore the project before making a QR code for it.',
        );
      }
      const replaced = await this.revokeLive(tx, tenant, projectId);
      await tx.insert(projectQrCodes).values({
        organizationId: tenant.organizationId,
        projectId,
        token: randomBytes(16).toString('base64url'),
        createdByUserId: tenant.userId,
      });
      await this.projects.audit(
        tx,
        tenant,
        replaced ? 'project.qr_replaced' : 'project.qr_created',
        { type: 'project', id: projectId },
        { projectId },
      );
      return this.live(tx, tenant.organizationId, projectId);
    });
  }

  revoke(tenant: TenantContext, projectId: string): Promise<ProjectQrState> {
    return this.projects.tx(tenant, async (tx) => {
      await this.projects.project(tx, tenant, projectId, true);
      if (await this.revokeLive(tx, tenant, projectId)) {
        await this.projects.audit(
          tx,
          tenant,
          'project.qr_revoked',
          { type: 'project', id: projectId },
          { projectId },
        );
      }
      return { qrCode: null };
    });
  }

  /**
   * Where a scanned code leads. A code from another business, or for a project the member cannot
   * see, reads as unknown; a turned-off code says so, so the person knows to ask for a new label.
   */
  resolve(tenant: TenantContext, token: string): Promise<QrResolution> {
    return this.projects.tx(tenant, async (tx) => {
      const [code] = await tx
        .select({ projectId: projectQrCodes.projectId, revokedAt: projectQrCodes.revokedAt })
        .from(projectQrCodes)
        .where(
          and(
            eq(projectQrCodes.organizationId, tenant.organizationId),
            eq(projectQrCodes.token, token),
          ),
        );
      if (!code) throw qrNotFound();
      const project = await this.projects.project(tx, tenant, code.projectId).catch(() => {
        throw qrNotFound();
      });
      if (code.revokedAt) throw qrRevoked();
      return {
        projectId: project.id,
        projectName: project.name,
        status: project.status,
        archived: project.archivedAt !== null,
      };
    });
  }

  async label(tenant: TenantContext, projectId: string) {
    const project = await this.projects.get(tenant, projectId);
    return this.projects.tx(tenant, async (tx) => {
      const { qrCode } = await this.live(tx, tenant.organizationId, projectId);
      if (!qrCode) {
        throw new ApiError(409, 'no_qr_code', 'Make a QR code for this project first.');
      }
      const [org] = await tx
        .select({ name: organizations.displayName })
        .from(organizations)
        .where(eq(organizations.id, tenant.organizationId));
      const { dates } = await organizationCalendar(tx, tenant.organizationId);
      const made = dates.date(qrCode.createdAt, 'long');
      const body = await renderQrLabel({
        businessName: org?.name ?? '',
        projectName: project.name,
        customer: project.customer.name,
        address: project.serviceLocation?.label ?? null,
        url: qrCode.url,
        footer: qrCode.createdBy ? `Made ${made} by ${qrCode.createdBy.name}` : `Made ${made}`,
      });
      const slug =
        project.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 40) || 'project';
      return { filename: `${slug}-qr-code.pdf`, body };
    });
  }
}
