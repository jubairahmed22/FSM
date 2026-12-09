import { Controller, Inject } from '@nestjs/common';
import { auditRoutes, type AuditEvent, type AuditEventQuery } from '@fsm/contracts';
import {
  and,
  auditEvents,
  desc,
  eq,
  lt,
  or,
  sql,
  users,
  withTenant,
  type DatabaseHandle,
} from '@fsm/database';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { DATABASE } from '../../database/database.module.js';

/** PLAT-008 audit viewer. Read-only: audit rows cannot be changed by any runtime role. */
@Controller()
export class AuditController {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  @Contract(auditRoutes.list)
  async list(
    @Tenant() tenant: TenantContext,
    @Input('query') query: AuditEventQuery,
  ): Promise<{ data: AuditEvent[]; nextCursor: string | null }> {
    const rows = await withTenant(this.database.db, tenant, (tx) =>
      tx
        .select({
          id: auditEvents.id,
          occurredAt: auditEvents.occurredAt,
          action: auditEvents.action,
          entityType: auditEvents.entityType,
          entityId: auditEvents.entityId,
          actorType: auditEvents.actorType,
          actorUserId: auditEvents.actorUserId,
          actorName: users.name,
          requestId: auditEvents.requestId,
          metadata: auditEvents.metadata,
        })
        .from(auditEvents)
        .leftJoin(users, eq(users.id, auditEvents.actorUserId))
        .where(
          and(
            eq(auditEvents.organizationId, tenant.organizationId),
            // UUIDv7 ids sort by creation time, so the id is a stable keyset cursor.
            query.cursor ? lt(auditEvents.id, query.cursor) : undefined,
            query.action
              ? or(
                  eq(auditEvents.action, query.action),
                  sql`${auditEvents.action} like ${`${query.action.replace(/[\\%_]/g, '\\$&')}.%`}`,
                )
              : undefined,
            query.entityType ? eq(auditEvents.entityType, query.entityType) : undefined,
            query.entityId ? eq(auditEvents.entityId, query.entityId) : undefined,
          ),
        )
        .orderBy(desc(auditEvents.id))
        .limit(query.limit + 1),
    );
    const page = rows.slice(0, query.limit);
    return {
      data: page.map((r) => ({
        id: r.id,
        occurredAt: r.occurredAt.toISOString(),
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        actor: { type: r.actorType, userId: r.actorUserId, name: r.actorName },
        requestId: r.requestId,
        metadata: r.metadata,
      })),
      nextCursor: rows.length > query.limit ? page.at(-1)!.id : null,
    };
  }
}
