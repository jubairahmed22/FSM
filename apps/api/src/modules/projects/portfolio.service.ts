import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Portfolio, PublicPortfolio, UpdatePortfolioInput } from '@fsm/contracts';
import { PORTFOLIO_MAX_SHOWCASES, showcasePlace } from '@fsm/domain';
import {
  and,
  desc,
  eq,
  inArray,
  isNull,
  portfolios,
  recordAuditEvent,
  serviceLocations,
  showcases,
  sql,
  withTenant,
  workProjects,
  type DatabaseHandle,
  type Transaction,
} from '@fsm/database';
import { ApiError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { DATABASE } from '../../database/database.module.js';
import { ProjectsService } from './projects.service.js';
import { ShowcasesService } from './showcases.service.js';

type PortfolioRow = typeof portfolios.$inferSelect;

const conflict = () =>
  new ApiError(
    409,
    'edit_conflict',
    'Someone else changed the portfolio while you were editing. Reload to see their changes.',
  );
const pageNotFound = () =>
  new ApiError(
    404,
    'portfolio_not_found',
    'This page is not available. It may have been taken down.',
  );
const newToken = () => randomBytes(18).toString('base64url');

/** Published, not archived, chosen for the portfolio. */
const listed = (org: string) =>
  and(
    eq(showcases.organizationId, org),
    eq(showcases.status, 'published'),
    eq(showcases.consentStatus, 'granted'),
    eq(showcases.inPortfolio, true),
    isNull(showcases.archivedAt),
  );

/**
 * VIS-029: the organization's public portfolio. It lists only showcases that are published
 * (so consented and approved) and that a publisher chose for it, each through its own cover
 * photo; nothing reaches it that is not already on a published showcase page.
 */
@Injectable()
export class PortfolioService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(ShowcasesService) private readonly showcases: ShowcasesService,
  ) {}

  private audit(
    tx: Transaction,
    tenant: TenantContext,
    action: string,
    id: string,
    metadata: Record<string, unknown>,
  ) {
    return recordAuditEvent(tx, {
      organizationId: tenant.organizationId,
      actor: { type: 'user', userId: tenant.userId },
      action,
      entityType: 'portfolio',
      entityId: id,
      request: currentRequestContext(),
      metadata,
    });
  }

  private async row(tx: Transaction, org: string, lock = false) {
    const query = tx.select().from(portfolios).where(eq(portfolios.organizationId, org));
    const [row] = lock ? await query.for('update') : await query;
    return row ?? null;
  }

  private async present(
    tx: Transaction,
    org: string,
    row: PortfolioRow | null,
  ): Promise<Portfolio> {
    const [{ n }] = (await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(showcases)
      .where(listed(org))) as [{ n: number }];
    return {
      enabled: row?.enabled ?? false,
      headline: row?.headline ?? '',
      intro: row?.intro ?? '',
      indexable: row?.indexable ?? false,
      embedOrigins: row?.embedOrigins ?? [],
      publicPath: row ? `/portfolio/${row.publicToken}` : null,
      embedPath: row ? `/portfolio/${row.publicToken}/embed` : null,
      listedCount: Number(n),
      updatedAt: row?.updatedAt.toISOString() ?? null,
      version: row?.version ?? 0,
    };
  }

  get(tenant: TenantContext): Promise<Portfolio> {
    return this.projects.tx(tenant, async (tx) =>
      this.present(tx, tenant.organizationId, await this.row(tx, tenant.organizationId)),
    );
  }

  update(tenant: TenantContext, input: UpdatePortfolioInput): Promise<Portfolio> {
    const org = tenant.organizationId;
    return this.projects.tx(tenant, async (tx) => {
      const row = await this.row(tx, org, true);
      if ((row?.version ?? 0) !== input.version) throw conflict();
      const { version: _v, ...fields } = input;
      const changed = (Object.keys(fields) as (keyof typeof fields)[]).filter((k) => {
        const before = row
          ? row[k]
          : k === 'embedOrigins'
            ? []
            : k === 'headline' || k === 'intro'
              ? ''
              : false;
        return JSON.stringify(fields[k]) !== JSON.stringify(before);
      });
      let saved: PortfolioRow;
      if (!row) {
        [saved] = (await tx
          .insert(portfolios)
          .values({
            organizationId: org,
            publicToken: newToken(),
            updatedByUserId: tenant.userId,
            ...fields,
          })
          .onConflictDoNothing()
          .returning()) as [PortfolioRow];
        // Someone else saved the first version at the same moment.
        if (!saved) throw conflict();
      } else if (changed.length === 0) {
        return this.present(tx, org, row);
      } else {
        [saved] = (await tx
          .update(portfolios)
          .set({
            ...fields,
            updatedByUserId: tenant.userId,
            version: sql`${portfolios.version} + 1`,
          })
          .where(eq(portfolios.id, row.id))
          .returning()) as [PortfolioRow];
      }
      if (changed.length || !row) {
        await this.audit(tx, tenant, 'portfolio.updated', saved.id, {
          changed,
          enabled: saved.enabled,
          indexable: saved.indexable,
          ...(changed.includes('embedOrigins') ? { embedOrigins: saved.embedOrigins } : {}),
        });
      }
      return this.present(tx, org, saved);
    });
  }

  rotateLink(tenant: TenantContext, version: number): Promise<Portfolio> {
    const org = tenant.organizationId;
    return this.projects.tx(tenant, async (tx) => {
      const row = await this.row(tx, org, true);
      if (!row) throw new ApiError(404, 'portfolio_not_found', 'Save the portfolio first.');
      if (row.version !== version) throw conflict();
      const [saved] = (await tx
        .update(portfolios)
        .set({
          publicToken: newToken(),
          updatedByUserId: tenant.userId,
          version: sql`${portfolios.version} + 1`,
        })
        .where(eq(portfolios.id, row.id))
        .returning()) as [PortfolioRow];
      await this.audit(tx, tenant, 'portfolio.link_rotated', row.id, {});
      return this.present(tx, org, saved);
    });
  }

  async publicView(token: string): Promise<PublicPortfolio> {
    const lookup = await this.database.db.execute<{ organization_id: string }>(
      sql`select * from portfolio_lookup(${token})`,
    );
    const org = lookup.rows[0]?.organization_id;
    if (!org) throw pageNotFound();
    return withTenant(this.database.db, { organizationId: org }, async (tx) => {
      const row = await this.row(tx, org);
      if (!row?.enabled) throw pageNotFound();
      const rows = await tx
        .select()
        .from(showcases)
        .where(listed(org))
        .orderBy(desc(showcases.publishedAt), desc(showcases.id))
        .limit(PORTFOLIO_MAX_SHOWCASES);
      const places = new Map<string, { city: string | null; region: string | null }>();
      const projectIds = [...new Set(rows.map((r) => r.projectId))];
      if (projectIds.length) {
        for (const p of await tx
          .select({
            id: workProjects.id,
            city: serviceLocations.city,
            region: serviceLocations.region,
          })
          .from(workProjects)
          .leftJoin(
            serviceLocations,
            and(
              eq(serviceLocations.organizationId, workProjects.organizationId),
              eq(serviceLocations.id, workProjects.serviceLocationId),
            ),
          )
          .where(and(eq(workProjects.organizationId, org), inArray(workProjects.id, projectIds)))) {
          places.set(p.id, { city: p.city, region: p.region });
        }
      }
      const cards = await this.showcases.publicCards(tx, org, rows);
      return {
        headline: row.headline,
        intro: row.intro,
        indexable: row.indexable,
        embedOrigins: row.embedOrigins,
        business: await this.showcases.publicBusiness(tx, org),
        showcases: cards.map((c) => ({
          title: c.showcase.title,
          serviceCategory: c.showcase.serviceCategory,
          place: showcasePlace(
            c.showcase.locationDisplay,
            places.get(c.showcase.projectId) ?? null,
          ),
          publishedAt: c.showcase.publishedAt!.toISOString(),
          path: c.path,
          cover: c.cover,
          photoCount: c.photoCount,
        })),
      };
    });
  }
}
