import { and, eq, inArray } from 'drizzle-orm';
import type { DbExecutor } from './client.js';
import { enqueueOutboxEvent } from './outbox.js';
import { customers } from './schema/crm.js';
import { users } from './schema/identity.js';
import { memberships, rolePermissions } from './schema/tenancy.js';
import {
  notificationMessages,
  notificationPreferences,
  type NOTIFICATION_CATEGORIES,
  type NOTIFICATION_SUPPRESS_REASONS,
  type NOTIFICATION_TEMPLATES,
} from './schema/notifications.js';

export interface NotificationInput {
  organizationId: string;
  template: (typeof NOTIFICATION_TEMPLATES)[number];
  /** The outbox event the worker handles, e.g. `quote.email_requested`. */
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  recipient: {
    email: string | null;
    userId?: string | null;
    customerId?: string | null;
  };
  /** Staff category the recipient may have turned off. */
  category?: (typeof NOTIFICATION_CATEGORIES)[number];
  /** Customer service emails respect the customer's consent flag. */
  customerConsent?: boolean;
  /** Set when the organization has turned this kind of message off. */
  disabledByOrganization?: boolean;
  entity?: { type: string; id: string };
  /**
   * The alert a team member sees in the app: one plain line and where it opens (a path starting
   * with `/`, or null). Ignored for customers.
   */
  inApp?: { headline: string; path: string | null };
  /** Template data; the worker renders it. `to` and `messageId` are added here. */
  payload: Record<string, unknown>;
}

/**
 * NOT-001/NOT-002: records a message in the delivery log and, unless an opt-out or a missing
 * address applies, queues it through the outbox in the caller's transaction, so it is sent only
 * after the change commits and never blocks the request.
 */
export async function queueNotification(
  tx: DbExecutor,
  input: NotificationInput,
): Promise<{ messageId: string; queued: boolean }> {
  const org = input.organizationId;
  let reason: (typeof NOTIFICATION_SUPPRESS_REASONS)[number] | null = null;
  if (input.disabledByOrganization) reason = 'disabled_by_organization';
  else if (!input.recipient.email) reason = 'no_address';
  else if (input.category && input.recipient.userId) {
    const [pref] = await tx
      .select({ email: notificationPreferences.email })
      .from(notificationPreferences)
      .where(
        and(
          eq(notificationPreferences.organizationId, org),
          eq(notificationPreferences.userId, input.recipient.userId),
          eq(notificationPreferences.category, input.category),
        ),
      );
    if (pref && !pref.email) reason = 'opted_out';
  } else if (input.customerConsent && input.recipient.customerId) {
    const [customer] = await tx
      .select({ serviceEmails: customers.serviceEmails })
      .from(customers)
      .where(and(eq(customers.organizationId, org), eq(customers.id, input.recipient.customerId)));
    if (customer && !customer.serviceEmails) reason = 'opted_out';
  }
  const [row] = await tx
    .insert(notificationMessages)
    .values({
      organizationId: org,
      template: input.template,
      category: input.category ?? null,
      recipientUserId: input.recipient.userId ?? null,
      recipientCustomerId: input.recipient.customerId ?? null,
      recipientEmail: input.recipient.email,
      status: reason ? 'suppressed' : 'queued',
      suppressReason: reason,
      entityType: input.entity?.type ?? null,
      entityId: input.entity?.id ?? null,
      // Alerts are for team members only; customers and outsiders get email alone.
      headline: input.recipient.userId ? (input.inApp?.headline ?? null) : null,
      linkPath: input.recipient.userId ? (input.inApp?.path ?? null) : null,
    })
    .returning({ id: notificationMessages.id });
  if (!reason) {
    await enqueueOutboxEvent(tx, {
      organizationId: org,
      eventType: input.eventType,
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId,
      payload: { ...input.payload, to: input.recipient.email, messageId: row!.id },
    });
  }
  return { messageId: row!.id, queued: !reason };
}

export interface StaffRecipient {
  userId: string;
  email: string;
  name: string;
}

/** Active members of the organization among `userIds`, with the address to notify. */
export async function activeStaff(
  tx: DbExecutor,
  organizationId: string,
  userIds: readonly (string | null | undefined)[],
): Promise<StaffRecipient[]> {
  const ids = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return [];
  return tx
    .select({ userId: users.id, email: users.email, name: users.name })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        eq(memberships.status, 'active'),
        eq(users.status, 'active'),
        inArray(memberships.userId, ids),
      ),
    );
}

/** Active members whose role grants `permission`, e.g. who can approve a refund. */
export async function staffWithPermission(
  tx: DbExecutor,
  organizationId: string,
  permission: string,
): Promise<StaffRecipient[]> {
  return tx
    .select({ userId: users.id, email: users.email, name: users.name })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .innerJoin(
      rolePermissions,
      and(
        eq(rolePermissions.organizationId, memberships.organizationId),
        eq(rolePermissions.roleId, memberships.roleId),
        eq(rolePermissions.permissionKey, permission),
      ),
    )
    .where(
      and(
        eq(memberships.organizationId, organizationId),
        eq(memberships.status, 'active'),
        eq(users.status, 'active'),
      ),
    );
}
