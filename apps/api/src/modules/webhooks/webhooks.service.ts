import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateWebhookEndpointInput,
  UpdateWebhookEndpointInput,
  WebhookDelivery,
  WebhookDeliveryDetail,
  WebhookDeliveryQuery,
  WebhookEndpoint,
  WebhookEndpointWithSecret,
} from '@fsm/contracts';
import {
  WEBHOOK_MAX_ATTEMPTS,
  WEBHOOK_SECRET_OVERLAP_HOURS,
  WEBHOOK_TEST_EVENT,
  WEBHOOK_URL_PROBLEM_MESSAGES,
  webhookUrlProblem,
} from '@fsm/domain';
import {
  and,
  asc,
  desc,
  eq,
  loadDataKey,
  lt,
  newId,
  newWebhookSecret,
  recordAuditEvent,
  sealSecret,
  sql,
  webhookDeliveries,
  webhookDeliveryAttempts,
  webhookEndpoints,
  webhookEnvelope,
  withTenant,
  type DataKey,
  type DatabaseHandle,
  type Transaction,
} from '@fsm/database';
import { ApiError, RequestValidationError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { APP_CONFIG, type AppConfig } from '../../config.js';
import { DATABASE } from '../../database/database.module.js';

type EndpointRow = typeof webhookEndpoints.$inferSelect;
type DeliveryRow = typeof webhookDeliveries.$inferSelect;

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const hintOf = (secret: string) => `…${secret.slice(-4)}`;

const notFound = () => new ApiError(404, 'webhook_not_found', 'Webhook endpoint not found.');

/** VIS-032: outbound webhook endpoints, their delivery log and manual replay. */
@Injectable()
export class WebhooksService {
  private readonly key: DataKey;

  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    this.key = loadDataKey(config.dataEncryptionKey, config.nodeEnv === 'production');
  }

  list(tenant: TenantContext): Promise<{ data: WebhookEndpoint[] }> {
    return withTenant(this.database.db, tenant, async (tx) => {
      const rows = await tx
        .select()
        .from(webhookEndpoints)
        .where(eq(webhookEndpoints.organizationId, tenant.organizationId))
        .orderBy(asc(webhookEndpoints.createdAt), asc(webhookEndpoints.id));
      const stats = await this.stats(tx, tenant.organizationId);
      return { data: rows.map((r) => this.present(r, stats.get(r.id))) };
    });
  }

  get(tenant: TenantContext, endpointId: string): Promise<WebhookEndpoint> {
    return withTenant(this.database.db, tenant, async (tx) => {
      const row = await this.load(tx, tenant, endpointId);
      const stats = await this.stats(tx, tenant.organizationId, endpointId);
      return this.present(row, stats.get(row.id));
    });
  }

  create(
    tenant: TenantContext,
    input: CreateWebhookEndpointInput,
  ): Promise<WebhookEndpointWithSecret> {
    this.assertUrl(input.url);
    return withTenant(this.database.db, tenant, async (tx) => {
      const secret = newWebhookSecret();
      const [row] = await tx
        .insert(webhookEndpoints)
        .values({
          organizationId: tenant.organizationId,
          url: input.url,
          description: input.description,
          eventTypes: input.eventTypes,
          secretSealed: sealSecret(secret, this.key),
          secretHint: hintOf(secret),
          createdByUserId: tenant.userId,
        })
        .returning();
      await this.audit(tx, tenant, 'webhook.created', row!.id, {
        url: row!.url,
        eventTypes: row!.eventTypes,
      });
      return { endpoint: this.present(row!, undefined), secret };
    });
  }

  update(
    tenant: TenantContext,
    endpointId: string,
    input: UpdateWebhookEndpointInput,
  ): Promise<WebhookEndpoint> {
    if (input.url !== undefined) this.assertUrl(input.url);
    return withTenant(this.database.db, tenant, async (tx) => {
      const before = await this.load(tx, tenant, endpointId, true);
      const changes: Partial<typeof webhookEndpoints.$inferInsert> = {};
      const from: Record<string, unknown> = {};
      const to: Record<string, unknown> = {};
      for (const key of ['url', 'description', 'eventTypes', 'enabled'] as const) {
        const next = input[key];
        if (next === undefined || JSON.stringify(next) === JSON.stringify(before[key])) continue;
        (changes as Record<string, unknown>)[key] = next;
        from[key] = before[key];
        to[key] = next;
      }
      let row = before;
      if (Object.keys(changes).length > 0) {
        [row] = (await tx
          .update(webhookEndpoints)
          .set(changes)
          .where(eq(webhookEndpoints.id, endpointId))
          .returning()) as [EndpointRow];
        const action =
          Object.keys(changes).length === 1 && changes.enabled !== undefined
            ? changes.enabled
              ? 'webhook.enabled'
              : 'webhook.disabled'
            : 'webhook.updated';
        await this.audit(tx, tenant, action, endpointId, { from, to });
      }
      const stats = await this.stats(tx, tenant.organizationId, endpointId);
      return this.present(row, stats.get(row.id));
    });
  }

  rotateSecret(tenant: TenantContext, endpointId: string): Promise<WebhookEndpointWithSecret> {
    return withTenant(this.database.db, tenant, async (tx) => {
      const before = await this.load(tx, tenant, endpointId, true);
      const secret = newWebhookSecret();
      const [row] = await tx
        .update(webhookEndpoints)
        .set({
          secretSealed: sealSecret(secret, this.key),
          secretHint: hintOf(secret),
          previousSecretSealed: before.secretSealed,
          previousSecretExpiresAt: sql`now() + make_interval(hours => ${WEBHOOK_SECRET_OVERLAP_HOURS})`,
          secretRotatedAt: sql`now()`,
        })
        .where(eq(webhookEndpoints.id, endpointId))
        .returning();
      await this.audit(tx, tenant, 'webhook.secret_rotated', endpointId, {
        previousHint: before.secretHint,
        hint: row!.secretHint,
      });
      const stats = await this.stats(tx, tenant.organizationId, endpointId);
      return { endpoint: this.present(row!, stats.get(endpointId)), secret };
    });
  }

  sendTest(tenant: TenantContext, endpointId: string): Promise<WebhookDelivery> {
    return withTenant(this.database.db, tenant, async (tx) => {
      const endpoint = await this.load(tx, tenant, endpointId);
      if (!endpoint.enabled) {
        throw new ApiError(409, 'webhook_disabled', 'Resume this endpoint before sending a test.');
      }
      const eventId = newId();
      const [row] = await tx
        .insert(webhookDeliveries)
        .values({
          organizationId: tenant.organizationId,
          endpointId,
          eventId,
          eventType: WEBHOOK_TEST_EVENT,
          body: webhookEnvelope({
            eventId,
            type: WEBHOOK_TEST_EVENT,
            occurredAt: new Date(),
            organizationId: tenant.organizationId,
            data: { message: 'Test event sent from webhook settings.' },
          }),
          maxAttempts: 1,
          nextAttemptAt: sql`now()`,
        })
        .returning();
      await this.audit(tx, tenant, 'webhook.test_sent', endpointId, { eventId });
      return this.presentDelivery(row!, endpoint.url);
    });
  }

  deliveries(
    tenant: TenantContext,
    query: WebhookDeliveryQuery,
  ): Promise<{ data: WebhookDelivery[]; nextCursor: string | null }> {
    return withTenant(this.database.db, tenant, async (tx) => {
      const d = webhookDeliveries;
      const rows = await tx
        .select({ delivery: d, url: webhookEndpoints.url })
        .from(d)
        .innerJoin(
          webhookEndpoints,
          and(
            eq(webhookEndpoints.organizationId, d.organizationId),
            eq(webhookEndpoints.id, d.endpointId),
          ),
        )
        .where(
          and(
            eq(d.organizationId, tenant.organizationId),
            query.endpointId ? eq(d.endpointId, query.endpointId) : undefined,
            query.status ? eq(d.status, query.status) : undefined,
            query.eventType ? eq(d.eventType, query.eventType) : undefined,
            // Ids are time-ordered, so the cursor is simply the last id seen.
            query.cursor ? lt(d.id, query.cursor) : undefined,
          ),
        )
        .orderBy(desc(d.id))
        .limit(query.limit + 1);
      const page = rows.slice(0, query.limit);
      return {
        data: page.map((r) => this.presentDelivery(r.delivery, r.url)),
        nextCursor: rows.length > query.limit ? page.at(-1)!.delivery.id : null,
      };
    });
  }

  delivery(tenant: TenantContext, deliveryId: string): Promise<WebhookDeliveryDetail> {
    return withTenant(this.database.db, tenant, async (tx) => {
      const { row, url } = await this.loadDelivery(tx, tenant, deliveryId);
      const attempts = await tx
        .select()
        .from(webhookDeliveryAttempts)
        .where(
          and(
            eq(webhookDeliveryAttempts.organizationId, tenant.organizationId),
            eq(webhookDeliveryAttempts.deliveryId, deliveryId),
          ),
        )
        .orderBy(desc(webhookDeliveryAttempts.attempt), desc(webhookDeliveryAttempts.id));
      return {
        ...this.presentDelivery(row, url),
        body: row.body,
        attemptLog: attempts.map((a) => ({
          attempt: a.attempt,
          attemptedAt: a.attemptedAt.toISOString(),
          durationMs: a.durationMs,
          statusCode: a.statusCode,
          error: a.error,
          responseExcerpt: a.responseExcerpt,
        })),
      };
    });
  }

  replay(tenant: TenantContext, deliveryId: string): Promise<WebhookDelivery> {
    return withTenant(this.database.db, tenant, async (tx) => {
      const { row: before, url, enabled } = await this.loadDelivery(tx, tenant, deliveryId, true);
      if (before.status === 'pending') {
        throw new ApiError(409, 'delivery_pending', 'This delivery is already waiting to be sent.');
      }
      if (!enabled) {
        throw new ApiError(409, 'webhook_disabled', 'Resume this endpoint before replaying.');
      }
      const [row] = await tx
        .update(webhookDeliveries)
        .set({
          status: 'pending',
          nextAttemptAt: sql`now()`,
          maxAttempts: before.attempts + WEBHOOK_MAX_ATTEMPTS,
          replayCount: before.replayCount + 1,
        })
        .where(eq(webhookDeliveries.id, deliveryId))
        .returning();
      await this.audit(tx, tenant, 'webhook.delivery_replayed', before.endpointId, {
        deliveryId,
        eventId: before.eventId,
        eventType: before.eventType,
        previousStatus: before.status,
      });
      return this.presentDelivery(row!, url);
    });
  }

  private assertUrl(url: string) {
    const problem = webhookUrlProblem(url, { allowInsecure: this.config.webhookAllowInsecureUrls });
    if (problem) {
      throw new RequestValidationError([
        { path: 'url', code: problem, message: WEBHOOK_URL_PROBLEM_MESSAGES[problem] },
      ]);
    }
  }

  private async load(
    tx: Transaction,
    tenant: TenantContext,
    endpointId: string,
    forUpdate = false,
  ): Promise<EndpointRow> {
    const q = tx
      .select()
      .from(webhookEndpoints)
      .where(
        and(
          eq(webhookEndpoints.organizationId, tenant.organizationId),
          eq(webhookEndpoints.id, endpointId),
        ),
      );
    const [row] = forUpdate ? await q.for('update') : await q;
    if (!row) throw notFound();
    return row;
  }

  private async loadDelivery(
    tx: Transaction,
    tenant: TenantContext,
    deliveryId: string,
    forUpdate = false,
  ) {
    const q = tx
      .select({
        row: webhookDeliveries,
        url: webhookEndpoints.url,
        enabled: webhookEndpoints.enabled,
      })
      .from(webhookDeliveries)
      .innerJoin(
        webhookEndpoints,
        and(
          eq(webhookEndpoints.organizationId, webhookDeliveries.organizationId),
          eq(webhookEndpoints.id, webhookDeliveries.endpointId),
        ),
      )
      .where(
        and(
          eq(webhookDeliveries.organizationId, tenant.organizationId),
          eq(webhookDeliveries.id, deliveryId),
        ),
      );
    const [found] = forUpdate ? await q.for('update', { of: webhookDeliveries }) : await q;
    if (!found) throw new ApiError(404, 'delivery_not_found', 'Delivery not found.');
    return found;
  }

  private async stats(tx: Transaction, organizationId: string, endpointId?: string) {
    const rows = await tx.execute<{
      endpoint_id: string;
      pending: number;
      failed: number;
      succeeded: number;
      last_status: 'pending' | 'succeeded' | 'failed' | null;
      last_at: string | null;
    }>(sql`
      select endpoint_id,
             count(*) filter (where status = 'pending')::int as pending,
             count(*) filter (where status = 'failed')::int as failed,
             count(*) filter (where status = 'succeeded')::int as succeeded,
             (array_agg(status order by id desc))[1] as last_status,
             max(coalesce(last_attempt_at, created_at)) as last_at
        from webhook_deliveries
       where organization_id = ${organizationId}
         ${endpointId ? sql`and endpoint_id = ${endpointId}` : sql``}
       group by endpoint_id`);
    return new Map(rows.rows.map((r) => [r.endpoint_id, r]));
  }

  private present(
    row: EndpointRow,
    stats:
      | {
          pending: number;
          failed: number;
          succeeded: number;
          last_status: 'pending' | 'succeeded' | 'failed' | null;
          last_at: string | null;
        }
      | undefined,
  ): WebhookEndpoint {
    const overlap =
      row.previousSecretExpiresAt && row.previousSecretExpiresAt > new Date()
        ? row.previousSecretExpiresAt
        : null;
    return {
      id: row.id,
      url: row.url,
      description: row.description,
      eventTypes: row.eventTypes,
      enabled: row.enabled,
      secretHint: row.secretHint,
      secretRotatedAt: iso(row.secretRotatedAt),
      previousSecretExpiresAt: iso(overlap),
      createdAt: row.createdAt.toISOString(),
      deliveries: {
        pending: stats?.pending ?? 0,
        failed: stats?.failed ?? 0,
        succeeded: stats?.succeeded ?? 0,
      },
      lastDelivery:
        stats?.last_status && stats.last_at
          ? { status: stats.last_status, at: new Date(stats.last_at).toISOString() }
          : null,
    };
  }

  private presentDelivery(row: DeliveryRow, endpointUrl: string): WebhookDelivery {
    return {
      id: row.id,
      endpointId: row.endpointId,
      endpointUrl,
      eventId: row.eventId,
      eventType: row.eventType,
      status: row.status,
      attempts: row.attempts,
      maxAttempts: row.maxAttempts,
      nextAttemptAt: row.status === 'pending' ? iso(row.nextAttemptAt) : null,
      lastAttemptAt: iso(row.lastAttemptAt),
      lastStatusCode: row.lastStatusCode,
      lastError: row.lastError,
      deliveredAt: iso(row.deliveredAt),
      replayCount: row.replayCount,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private audit(
    tx: Transaction,
    tenant: TenantContext,
    action: string,
    endpointId: string,
    metadata: Record<string, unknown>,
  ) {
    return recordAuditEvent(tx, {
      organizationId: tenant.organizationId,
      actor: { type: 'user', userId: tenant.userId },
      action,
      entityType: 'webhook_endpoint',
      entityId: endpointId,
      request: currentRequestContext(),
      metadata,
    });
  }
}
