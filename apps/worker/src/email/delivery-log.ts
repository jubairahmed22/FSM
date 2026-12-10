import { and, eq, ne, notificationMessages, sql, withTenant, type Database } from '@fsm/database';
import type { RecordDelivery } from '../consumers.js';

/** Writes each attempt's outcome to `notification_messages` (NOT-001 delivery log). */
export function createDeliveryRecorder(db: Database): RecordDelivery {
  return (event, messageId, outcome) =>
    withTenant(db, { organizationId: event.organizationId }, async (tx) => {
      const row = and(
        eq(notificationMessages.organizationId, event.organizationId),
        eq(notificationMessages.id, messageId),
        // A sent message stays sent, even if a late retry reports an error.
        ne(notificationMessages.status, 'sent'),
      );
      if (outcome.status === 'sent') {
        await tx
          .update(notificationMessages)
          .set({
            status: 'sent',
            sentAt: sql`now()`,
            attempts: sql`${notificationMessages.attempts} + 1`,
            lastError: null,
          })
          .where(row);
      } else {
        await tx
          .update(notificationMessages)
          .set({
            status: 'failed',
            attempts: sql`${notificationMessages.attempts} + 1`,
            lastError: outcome.error,
          })
          .where(row);
      }
    });
}
