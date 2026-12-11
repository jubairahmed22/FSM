import { Inject, Injectable } from '@nestjs/common';
import type {
  Asset,
  AssetDetail,
  AssetHistoryEntry,
  AssetListQuery,
  CreateAssetInput,
  RecordAssetEventInput,
  SetJobAssetsInput,
  UpdateAssetInput,
} from '@fsm/contracts';
import {
  and,
  asc,
  assetEvents,
  assets,
  customers,
  desc,
  eq,
  inArray,
  jobAssets,
  jobs,
  jobVisits,
  or,
  recordAuditEvent,
  serviceLocations,
  sql,
  users,
  withTenant,
  type DatabaseHandle,
  type SQL,
  type Transaction,
} from '@fsm/database';
import { warrantyState } from '@fsm/domain';
import { ApiError, RequestValidationError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { DATABASE } from '../../database/database.module.js';
import { likeEscape } from '../customers/customer-rules.js';

const notFound = () => new ApiError(404, 'asset_not_found', 'Equipment not found.');
const conflict = () =>
  new ApiError(
    409,
    'edit_conflict',
    'Someone else changed this equipment while you were editing. Reload to see their changes.',
  );
const invalid = (path: string, code: string, message: string) =>
  new RequestValidationError([{ path, code, message }]);

const orgToday = (organizationId: string) =>
  sql<string>`(now() at time zone (select timezone from organizations where id = ${organizationId}))::date::text`;

/** The latest day it was worked on: a recorded event or a linked job's first visit. */
const lastServiced = sql<string | null>`greatest(
  (select max(e.occurred_on) from asset_events e
    where e.organization_id = ${assets.organizationId} and e.asset_id = ${assets.id}),
  (select max((select min(v.start_at at time zone v.timezone) from job_visits v
      where v.organization_id = ja.organization_id and v.job_id = ja.job_id and v.status <> 'cancelled'))::date
    from job_assets ja where ja.organization_id = ${assets.organizationId} and ja.asset_id = ${assets.id})
)::text`;

/** JOB-008: equipment at customer locations, with warranty and service history. */
@Injectable()
export class AssetsService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  private tx<T>(tenant: TenantContext, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(this.database.db, tenant, fn);
  }

  private audit(
    tx: Transaction,
    tenant: TenantContext,
    action: string,
    entity: { type: string; id: string },
    metadata: Record<string, unknown> = {},
  ) {
    return recordAuditEvent(tx, {
      organizationId: tenant.organizationId,
      actor: { type: 'user', userId: tenant.userId },
      action,
      entityType: entity.type,
      entityId: entity.id,
      request: currentRequestContext(),
      metadata,
    });
  }

  private async select(tx: Transaction, tenant: TenantContext, where: SQL | undefined) {
    const org = tenant.organizationId;
    const rows = await tx
      .select({
        asset: assets,
        location: serviceLocations,
        customer: { id: customers.id, displayName: customers.displayName },
        createdBy: { id: users.id, name: users.name },
        lastServicedOn: lastServiced,
        today: orgToday(org),
      })
      .from(assets)
      .innerJoin(
        serviceLocations,
        and(
          eq(serviceLocations.organizationId, assets.organizationId),
          eq(serviceLocations.id, assets.serviceLocationId),
        ),
      )
      .innerJoin(
        customers,
        and(
          eq(customers.organizationId, serviceLocations.organizationId),
          eq(customers.id, serviceLocations.customerId),
        ),
      )
      .leftJoin(users, eq(users.id, assets.createdByUserId))
      .where(and(eq(assets.organizationId, org), where))
      .orderBy(asc(customers.displayName), asc(assets.name), asc(assets.id))
      .limit(500);
    return rows.map((r): Asset => ({
      id: r.asset.id,
      customer: { id: r.customer.id, name: r.customer.displayName },
      serviceLocation: {
        id: r.location.id,
        label: [r.location.name, r.location.line1, r.location.city].filter(Boolean).join(', '),
      },
      name: r.asset.name,
      category: r.asset.category,
      manufacturer: r.asset.manufacturer,
      model: r.asset.model,
      serialNumber: r.asset.serialNumber,
      installedOn: r.asset.installedOn,
      warrantyExpiresOn: r.asset.warrantyExpiresOn,
      notes: r.asset.notes,
      warranty: warrantyState(r.asset.warrantyExpiresOn, r.today),
      status: r.asset.status,
      lastServicedOn: r.lastServicedOn,
      createdBy: r.createdBy?.id ? { id: r.createdBy.id, name: r.createdBy.name } : null,
      createdAt: r.asset.createdAt.toISOString(),
      updatedAt: r.asset.updatedAt.toISOString(),
      version: r.asset.version,
    }));
  }

  async list(tenant: TenantContext, q: AssetListQuery): Promise<{ data: Asset[] }> {
    return this.tx(tenant, async (tx) => {
      const conditions: (SQL | undefined)[] = [];
      if (q.status !== 'all') conditions.push(eq(assets.status, q.status));
      if (q.serviceLocationId) conditions.push(eq(assets.serviceLocationId, q.serviceLocationId));
      if (q.customerId) conditions.push(eq(serviceLocations.customerId, q.customerId));
      if (q.jobId) {
        conditions.push(
          sql`exists (select 1 from job_assets ja where ja.organization_id = ${assets.organizationId}
            and ja.asset_id = ${assets.id} and ja.job_id = ${q.jobId})`,
        );
      }
      if (q.q) {
        const like = `%${likeEscape(q.q)}%`;
        conditions.push(
          or(
            sql`${assets.name} ilike ${like}`,
            sql`${assets.model} ilike ${like}`,
            sql`${assets.serialNumber} ilike ${like}`,
          ),
        );
      }
      return { data: await this.select(tx, tenant, and(...conditions)) };
    });
  }

  get(tenant: TenantContext, id: string): Promise<AssetDetail> {
    return this.tx(tenant, (tx) => this.load(tx, tenant, id));
  }

  private async load(tx: Transaction, tenant: TenantContext, id: string): Promise<AssetDetail> {
    const [asset] = await this.select(tx, tenant, eq(assets.id, id));
    if (!asset) throw notFound();
    return { ...asset, history: await this.history(tx, tenant, id) };
  }

  private async history(
    tx: Transaction,
    tenant: TenantContext,
    id: string,
  ): Promise<AssetHistoryEntry[]> {
    const org = tenant.organizationId;
    const linked = await tx
      .select({
        id: jobs.id,
        number: jobs.number,
        title: jobs.title,
        status: jobs.status,
        on: sql<string>`coalesce(
          (select min(v.start_at at time zone v.timezone)::date from ${jobVisits} v
            where v.organization_id = ${jobs.organizationId} and v.job_id = ${jobs.id}
              and v.status <> 'cancelled' and v.start_at is not null),
          (${jobAssets.linkedAt} at time zone (select timezone from organizations where id = ${org}))::date
        )::text`,
      })
      .from(jobAssets)
      .innerJoin(
        jobs,
        and(eq(jobs.organizationId, jobAssets.organizationId), eq(jobs.id, jobAssets.jobId)),
      )
      .where(and(eq(jobAssets.organizationId, org), eq(jobAssets.assetId, id)));
    const events = await tx
      .select({
        event: assetEvents,
        job: { id: jobs.id, number: jobs.number },
        recordedBy: { id: users.id, name: users.name },
      })
      .from(assetEvents)
      .leftJoin(
        jobs,
        and(eq(jobs.organizationId, assetEvents.organizationId), eq(jobs.id, assetEvents.jobId)),
      )
      .leftJoin(users, eq(users.id, assetEvents.recordedByUserId))
      .where(and(eq(assetEvents.organizationId, org), eq(assetEvents.assetId, id)))
      .orderBy(desc(assetEvents.createdAt));
    const entries: AssetHistoryEntry[] = [
      ...linked.map((j): AssetHistoryEntry => ({
        kind: 'job',
        on: j.on,
        job: { id: j.id, number: j.number, title: j.title, status: j.status },
      })),
      ...events.map((e): AssetHistoryEntry => ({
        kind: 'event',
        on: e.event.occurredOn,
        id: e.event.id,
        type: e.event.type,
        description: e.event.description,
        job: e.job?.id ? { id: e.job.id, number: e.job.number } : null,
        recordedBy: e.recordedBy?.id ? { id: e.recordedBy.id, name: e.recordedBy.name } : null,
        recordedAt: e.event.createdAt.toISOString(),
      })),
    ];
    // Newest day first; on the same day, events after the job they belong to.
    return entries.sort((a, b) =>
      a.on === b.on ? (a.kind === b.kind ? 0 : a.kind === 'event' ? -1 : 1) : a.on < b.on ? 1 : -1,
    );
  }

  private checkDates(installedOn: string | null, warrantyExpiresOn: string | null) {
    if (installedOn && warrantyExpiresOn && warrantyExpiresOn < installedOn) {
      throw invalid(
        'body.warrantyExpiresOn',
        'warranty_before_install',
        'The warranty cannot end before the equipment was installed',
      );
    }
  }

  async create(tenant: TenantContext, input: CreateAssetInput): Promise<AssetDetail> {
    this.checkDates(input.installedOn, input.warrantyExpiresOn);
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const [location] = await tx
        .select({ id: serviceLocations.id, status: serviceLocations.status })
        .from(serviceLocations)
        .where(
          and(
            eq(serviceLocations.organizationId, org),
            eq(serviceLocations.id, input.serviceLocationId),
          ),
        );
      if (!location) {
        throw new ApiError(404, 'location_not_found', 'Service location not found.');
      }
      const [row] = await tx
        .insert(assets)
        .values({ ...input, organizationId: org, createdByUserId: tenant.userId })
        .returning({ id: assets.id });
      await this.audit(
        tx,
        tenant,
        'asset.created',
        { type: 'asset', id: row!.id },
        {
          name: input.name,
          serviceLocationId: input.serviceLocationId,
        },
      );
      return this.load(tx, tenant, row!.id);
    });
  }

  async update(tenant: TenantContext, id: string, input: UpdateAssetInput): Promise<AssetDetail> {
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const [before] = await tx
        .select()
        .from(assets)
        .where(and(eq(assets.organizationId, org), eq(assets.id, id)))
        .for('update');
      if (!before) throw notFound();
      if (before.version !== input.version) throw conflict();
      const { version: _version, ...changes } = input;
      this.checkDates(
        changes.installedOn !== undefined ? changes.installedOn : before.installedOn,
        changes.warrantyExpiresOn !== undefined
          ? changes.warrantyExpiresOn
          : before.warrantyExpiresOn,
      );
      const changed = (Object.keys(changes) as (keyof typeof changes)[]).filter(
        (k) => changes[k] !== undefined && changes[k] !== before[k],
      );
      if (changed.length > 0) {
        await tx
          .update(assets)
          .set({ ...changes, version: before.version + 1 })
          .where(and(eq(assets.organizationId, org), eq(assets.id, id)));
        const action =
          changes.status && changes.status !== before.status
            ? changes.status === 'archived'
              ? 'asset.archived'
              : 'asset.restored'
            : 'asset.updated';
        await this.audit(tx, tenant, action, { type: 'asset', id }, { fields: changed });
      }
      return this.load(tx, tenant, id);
    });
  }

  async recordEvent(
    tenant: TenantContext,
    id: string,
    input: RecordAssetEventInput,
  ): Promise<AssetDetail> {
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const [asset] = await tx
        .select({ id: assets.id, status: assets.status, today: orgToday(org) })
        .from(assets)
        .where(and(eq(assets.organizationId, org), eq(assets.id, id)));
      if (!asset) throw notFound();
      if (asset.status === 'archived') {
        throw new ApiError(
          409,
          'asset_archived',
          'Restore this equipment to record service on it.',
        );
      }
      if (input.occurredOn > asset.today) {
        throw invalid('body.occurredOn', 'date_in_future', 'The date cannot be in the future');
      }
      if (input.jobId) {
        const [link] = await tx
          .select({ jobId: jobAssets.jobId })
          .from(jobAssets)
          .where(
            and(
              eq(jobAssets.organizationId, org),
              eq(jobAssets.assetId, id),
              eq(jobAssets.jobId, input.jobId),
            ),
          );
        if (!link) {
          throw invalid('body.jobId', 'job_not_linked', 'Link the job to this equipment first');
        }
      }
      const [row] = await tx
        .insert(assetEvents)
        .values({ ...input, organizationId: org, assetId: id, recordedByUserId: tenant.userId })
        .returning({ id: assetEvents.id });
      await this.audit(
        tx,
        tenant,
        'asset.event_recorded',
        { type: 'asset', id },
        {
          eventId: row!.id,
          type: input.type,
          occurredOn: input.occurredOn,
        },
      );
      return this.load(tx, tenant, id);
    });
  }

  async setJobAssets(
    tenant: TenantContext,
    jobId: string,
    input: SetJobAssetsInput,
  ): Promise<{ data: Asset[] }> {
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const [job] = await tx
        .select({ id: jobs.id, serviceLocationId: jobs.serviceLocationId, status: jobs.status })
        .from(jobs)
        .where(and(eq(jobs.organizationId, org), eq(jobs.id, jobId)))
        .for('update');
      if (!job) throw new ApiError(404, 'job_not_found', 'Job not found.');
      const wanted = [...new Set(input.assetIds)];
      const current = await tx
        .select({ assetId: jobAssets.assetId })
        .from(jobAssets)
        .where(and(eq(jobAssets.organizationId, org), eq(jobAssets.jobId, jobId)));
      const had = new Set(current.map((c) => c.assetId));
      const added = wanted.filter((a) => !had.has(a));
      const removed = [...had].filter((a) => !wanted.includes(a));
      if (added.length > 0) {
        const found = await tx
          .select({ id: assets.id, locationId: assets.serviceLocationId, status: assets.status })
          .from(assets)
          .where(and(eq(assets.organizationId, org), inArray(assets.id, added)));
        if (found.length !== added.length) throw notFound();
        if (found.some((a) => a.locationId !== job.serviceLocationId)) {
          throw new ApiError(
            409,
            'asset_elsewhere',
            'Only equipment at the job location can be added to the job.',
          );
        }
        if (found.some((a) => a.status === 'archived')) {
          throw new ApiError(409, 'asset_archived', 'Archived equipment cannot be added to a job.');
        }
        await tx.insert(jobAssets).values(
          added.map((assetId) => ({
            organizationId: org,
            jobId,
            assetId,
            linkedByUserId: tenant.userId,
          })),
        );
      }
      if (removed.length > 0) {
        const recorded = await tx
          .select({ assetId: assetEvents.assetId })
          .from(assetEvents)
          .where(
            and(
              eq(assetEvents.organizationId, org),
              eq(assetEvents.jobId, jobId),
              inArray(assetEvents.assetId, removed),
            ),
          )
          .limit(1);
        if (recorded.length > 0) {
          throw new ApiError(
            409,
            'asset_has_job_events',
            'Service was recorded against this job on that equipment, so it stays linked.',
          );
        }
        await tx
          .delete(jobAssets)
          .where(
            and(
              eq(jobAssets.organizationId, org),
              eq(jobAssets.jobId, jobId),
              inArray(jobAssets.assetId, removed),
            ),
          );
      }
      if (added.length > 0 || removed.length > 0) {
        await this.audit(
          tx,
          tenant,
          'job.assets_changed',
          { type: 'job', id: jobId },
          {
            added,
            removed,
          },
        );
      }
      const data = await this.select(
        tx,
        tenant,
        sql`exists (select 1 from job_assets ja where ja.organization_id = ${assets.organizationId}
          and ja.asset_id = ${assets.id} and ja.job_id = ${jobId})`,
      );
      return { data };
    });
  }
}
