import { foreignKey, index, pgTable, unique, uuid } from 'drizzle-orm/pg-core';
import { id, organizationId, timestamps } from './columns.js';
import { customers } from './crm.js';
import { users } from './identity.js';
import { jobs } from './jobs.js';
import { notificationMessages } from './notifications.js';
import { organizations } from './tenancy.js';

/**
 * VIS-030 / C.5.9: a request to a customer to review the business, at most one per job. The
 * email links straight to the business's review page for every customer — no rating step that
 * filters who is sent on (no review gating) and no incentive. Delivery, including a suppressed
 * send to a customer who opted out of service emails, is the linked notification message.
 */
export const reviewRequests = pgTable(
  'review_requests',
  {
    id: id(),
    organizationId: organizationId().references(() => organizations.id),
    jobId: uuid().notNull(),
    customerId: uuid().notNull(),
    messageId: uuid()
      .notNull()
      .references(() => notificationMessages.id),
    /** Who asked; null when the request went out automatically after completion. */
    requestedByUserId: uuid().references(() => users.id),
    ...timestamps(),
  },
  (t) => [
    unique('review_requests_job_unique').on(t.organizationId, t.jobId),
    foreignKey({
      name: 'review_requests_job_fk',
      columns: [t.organizationId, t.jobId],
      foreignColumns: [jobs.organizationId, jobs.id],
    }),
    foreignKey({
      name: 'review_requests_customer_fk',
      columns: [t.organizationId, t.customerId],
      foreignColumns: [customers.organizationId, customers.id],
    }),
    index('review_requests_org_customer_idx').on(t.organizationId, t.customerId),
  ],
);
