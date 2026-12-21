import { Inject, Injectable } from '@nestjs/common';
import type {
  Alert,
  AlertList,
  AlertListQuery,
  MarkAlertsReadInput,
  NotificationListQuery,
  NotificationMessage,
  NotificationPreference,
  NotificationSettings,
  UpdateNotificationSettingsInput,
} from '@fsm/contracts';
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CATEGORY_LABELS,
  NOTIFICATION_CATEGORY_PERMISSION,
} from '@fsm/domain';
import {
  and,
  customers,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNotNull,
  isNull,
  lt,
  notificationMessages,
  notificationPreferences,
  organizations,
  organizationSettings,
  queueNotification,
  recordAuditEvent,
  sql,
  users,
  withTenant,
  type DatabaseHandle,
  type Transaction,
} from '@fsm/database';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { DATABASE } from '../../database/database.module.js';

type MessageRow = typeof notificationMessages.$inferSelect & {
  userName: string | null;
  customerName: string | null;
};

@Injectable()
export class NotificationsService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  private tx<T>(tenant: TenantContext, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(this.database.db, tenant, fn);
  }

  // ---- My preferences (NOT-001) ---------------------------------------------------------------

  getPreferences(tenant: TenantContext) {
    return this.tx(tenant, (tx) => this.preferences(tx, tenant));
  }

  updatePreferences(
    tenant: TenantContext,
    input: { preferences: { category: NotificationPreference['category']; email: boolean }[] },
  ) {
    return this.tx(tenant, async (tx) => {
      for (const p of input.preferences) {
        await tx
          .insert(notificationPreferences)
          .values({
            organizationId: tenant.organizationId,
            userId: tenant.userId,
            category: p.category,
            email: p.email,
          })
          .onConflictDoUpdate({
            target: [
              notificationPreferences.organizationId,
              notificationPreferences.userId,
              notificationPreferences.category,
            ],
            set: { email: p.email },
          });
      }
      return this.preferences(tx, tenant);
    });
  }

  private async preferences(tx: Transaction, tenant: TenantContext) {
    const rows = await tx
      .select({ category: notificationPreferences.category, email: notificationPreferences.email })
      .from(notificationPreferences)
      .where(
        and(
          eq(notificationPreferences.organizationId, tenant.organizationId),
          eq(notificationPreferences.userId, tenant.userId),
        ),
      );
    const stored = new Map(rows.map((r) => [r.category, r.email]));
    return {
      preferences: NOTIFICATION_CATEGORIES.filter((category) => {
        const needs = NOTIFICATION_CATEGORY_PERMISSION[category];
        return !needs || tenant.permissions.has(needs);
      }).map((category) => ({
        category,
        ...NOTIFICATION_CATEGORY_LABELS[category],
        // Staff emails are on until the member turns them off.
        email: stored.get(category) ?? true,
      })),
    };
  }

  // ---- Organization switches (NOT-002) ---------------------------------------------------------

  getSettings(tenant: TenantContext): Promise<NotificationSettings> {
    return this.tx(tenant, (tx) => this.settings(tx, tenant));
  }

  updateSettings(
    tenant: TenantContext,
    patch: UpdateNotificationSettingsInput,
  ): Promise<NotificationSettings> {
    return this.tx(tenant, async (tx) => {
      const before = await this.settings(tx, tenant);
      const input: NotificationSettings = {
        customerVisitEmails: patch.customerVisitEmails ?? before.customerVisitEmails,
        customerRequestEmails: patch.customerRequestEmails ?? before.customerRequestEmails,
        customerPortal: patch.customerPortal ?? before.customerPortal,
        reviewUrl: patch.reviewUrl !== undefined ? patch.reviewUrl : before.reviewUrl,
        reviewRequestDelayDays:
          patch.reviewRequestDelayDays !== undefined
            ? patch.reviewRequestDelayDays
            : before.reviewRequestDelayDays,
      };
      const keys = Object.keys(input) as (keyof NotificationSettings)[];
      if (keys.every((k) => before[k] === input[k])) return before;
      await tx
        .update(organizationSettings)
        .set({
          customerVisitEmails: input.customerVisitEmails,
          customerRequestEmails: input.customerRequestEmails,
          customerPortal: input.customerPortal,
          reviewUrl: input.reviewUrl,
          reviewRequestDelayDays: input.reviewRequestDelayDays,
          // Turning automatic requests on starts from now: jobs completed earlier are left alone.
          reviewRequestsAutoSince:
            input.reviewRequestDelayDays === null
              ? null
              : before.reviewRequestDelayDays === null
                ? sql`now()`
                : sql`${organizationSettings.reviewRequestsAutoSince}`,
          version: sql`${organizationSettings.version} + 1`,
        })
        .where(eq(organizationSettings.organizationId, tenant.organizationId));
      await recordAuditEvent(tx, {
        organizationId: tenant.organizationId,
        actor: { type: 'user', userId: tenant.userId },
        action: 'notification_settings.updated',
        entityType: 'organization',
        entityId: tenant.organizationId,
        request: currentRequestContext(),
        metadata: { from: before, to: input },
      });
      return this.settings(tx, tenant);
    });
  }

  private async settings(tx: Transaction, tenant: TenantContext): Promise<NotificationSettings> {
    const [row] = await tx
      .select({
        customerVisitEmails: organizationSettings.customerVisitEmails,
        customerRequestEmails: organizationSettings.customerRequestEmails,
        customerPortal: organizationSettings.customerPortal,
        reviewUrl: organizationSettings.reviewUrl,
        reviewRequestDelayDays: organizationSettings.reviewRequestDelayDays,
      })
      .from(organizationSettings)
      .where(eq(organizationSettings.organizationId, tenant.organizationId));
    return {
      customerVisitEmails: row?.customerVisitEmails ?? false,
      customerRequestEmails: row?.customerRequestEmails ?? true,
      customerPortal: row?.customerPortal ?? false,
      reviewUrl: row?.reviewUrl ?? null,
      reviewRequestDelayDays: row?.reviewRequestDelayDays ?? null,
    };
  }

  // ---- My alerts (in-app) -----------------------------------------------------------------------

  /** Only the member's own alerts: the line and link written when the message was queued. */
  private mine(tenant: TenantContext) {
    return and(
      eq(notificationMessages.organizationId, tenant.organizationId),
      eq(notificationMessages.recipientUserId, tenant.userId),
      isNotNull(notificationMessages.headline),
    );
  }

  private unread(tx: Transaction, tenant: TenantContext) {
    return tx
      .select({ n: sql<number>`count(*)::int` })
      .from(notificationMessages)
      .where(and(this.mine(tenant), isNull(notificationMessages.readAt)))
      .then((r) => r[0]?.n ?? 0);
  }

  alerts(tenant: TenantContext, query: AlertListQuery): Promise<AlertList> {
    return this.tx(tenant, async (tx) => {
      const rows = await tx
        .select({
          id: notificationMessages.id,
          template: notificationMessages.template,
          headline: notificationMessages.headline,
          path: notificationMessages.linkPath,
          createdAt: notificationMessages.createdAt,
          readAt: notificationMessages.readAt,
        })
        .from(notificationMessages)
        .where(
          and(
            this.mine(tenant),
            query.cursor ? lt(notificationMessages.id, query.cursor) : undefined,
          ),
        )
        .orderBy(desc(notificationMessages.id))
        .limit(query.limit + 1);
      const page = rows.slice(0, query.limit);
      return {
        data: page.map((r): Alert => ({
          id: r.id,
          template: r.template,
          headline: r.headline!,
          path: r.path,
          createdAt: r.createdAt.toISOString(),
          readAt: r.readAt?.toISOString() ?? null,
        })),
        nextCursor: rows.length > query.limit ? page[page.length - 1]!.id : null,
        unread: await this.unread(tx, tenant),
      };
    });
  }

  markAlertsRead(tenant: TenantContext, input: MarkAlertsReadInput): Promise<{ unread: number }> {
    return this.tx(tenant, async (tx) => {
      await tx
        .update(notificationMessages)
        .set({ readAt: sql`now()` })
        .where(
          and(
            this.mine(tenant),
            isNull(notificationMessages.readAt),
            input.ids ? inArray(notificationMessages.id, input.ids) : undefined,
          ),
        );
      return { unread: await this.unread(tx, tenant) };
    });
  }

  // ---- Delivery log ----------------------------------------------------------------------------

  list(tenant: TenantContext, query: NotificationListQuery) {
    return this.tx(tenant, async (tx) => {
      const rows = await this.select(tx)
        .where(
          and(
            eq(notificationMessages.organizationId, tenant.organizationId),
            // UUIDv7 ids sort by creation time, so the id is a stable keyset cursor.
            query.cursor ? lt(notificationMessages.id, query.cursor) : undefined,
            query.status ? eq(notificationMessages.status, query.status) : undefined,
            query.template ? eq(notificationMessages.template, query.template) : undefined,
          ),
        )
        .orderBy(desc(notificationMessages.id))
        .limit(query.limit + 1);
      const page = rows.slice(0, query.limit);
      return {
        data: page.map(present),
        nextCursor: rows.length > query.limit ? page[page.length - 1]!.id : null,
      };
    });
  }

  sendTest(tenant: TenantContext): Promise<NotificationMessage> {
    return this.tx(tenant, async (tx) => {
      const [me] = await tx
        .select({ email: users.email, name: users.name, org: organizations.displayName })
        .from(users)
        .innerJoin(organizations, eq(organizations.id, tenant.organizationId))
        .where(eq(users.id, tenant.userId));
      const { messageId } = await queueNotification(tx, {
        organizationId: tenant.organizationId,
        template: 'test',
        eventType: 'notification.test_requested',
        aggregateType: 'organization',
        aggregateId: tenant.organizationId,
        recipient: { email: me!.email, userId: tenant.userId },
        payload: { organizationDisplayName: me!.org, recipientName: me!.name },
      });
      const [row] = await this.select(tx).where(
        and(
          eq(notificationMessages.organizationId, tenant.organizationId),
          eq(notificationMessages.id, messageId),
        ),
      );
      return present(row!);
    });
  }

  private select(tx: Transaction) {
    return tx
      .select({
        ...getTableColumns(notificationMessages),
        userName: users.name,
        customerName: customers.displayName,
      })
      .from(notificationMessages)
      .leftJoin(users, eq(users.id, notificationMessages.recipientUserId))
      .leftJoin(
        customers,
        and(
          eq(customers.organizationId, notificationMessages.organizationId),
          eq(customers.id, notificationMessages.recipientCustomerId),
        ),
      );
  }
}

function present(row: MessageRow): NotificationMessage {
  return {
    id: row.id,
    template: row.template,
    category: row.category,
    recipient: {
      email: row.recipientEmail,
      userId: row.recipientUserId,
      customerId: row.recipientCustomerId,
      name: row.userName ?? row.customerName,
    },
    status: row.status,
    suppressReason: row.suppressReason,
    attempts: row.attempts,
    lastError: row.lastError,
    sentAt: row.sentAt?.toISOString() ?? null,
    entity: row.entityType && row.entityId ? { type: row.entityType, id: row.entityId } : null,
    createdAt: row.createdAt.toISOString(),
  };
}
