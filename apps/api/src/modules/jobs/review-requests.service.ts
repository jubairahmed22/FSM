import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ReviewRequestBlocker, ReviewRequestStatus } from '@fsm/contracts';
import {
  and,
  customers,
  eq,
  notificationMessages,
  organizationSettings,
  organizations,
  queueNotification,
  recordAuditEvent,
  reviewRequests,
  users,
  withTenant,
  type DatabaseHandle,
  type Transaction,
} from '@fsm/database';
import { ApiError } from '../../common/api-error.js';
import { emailPreferencesUrl } from '../../common/email-preferences-token.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { APP_CONFIG, type AppConfig } from '../../config.js';
import { DATABASE } from '../../database/database.module.js';
import { JobsService } from './jobs.service.js';

const BLOCKER_MESSAGES: Record<ReviewRequestBlocker, string> = {
  job_not_completed: 'Ask for a review once the job is completed.',
  no_review_link: 'Add your review page link in notification settings first.',
  no_customer_email: 'This customer has no email address.',
  already_requested: 'This customer was already asked for a review after this job.',
};

/**
 * VIS-030 review requests: one email per completed job with the organization's review link.
 * Every customer gets the same direct link — there is no "were you happy?" step that would only
 * send satisfied customers on, and no incentive. Customers who turned service emails off are not
 * emailed; the delivery log shows the request as suppressed.
 */
@Injectable()
export class ReviewRequestsService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(JobsService) private readonly jobs: JobsService,
  ) {}

  private tx<T>(tenant: TenantContext, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(this.database.db, tenant, fn);
  }

  get(tenant: TenantContext, jobId: string): Promise<ReviewRequestStatus> {
    return this.tx(tenant, (tx) => this.status(tx, tenant, jobId));
  }

  send(tenant: TenantContext, jobId: string): Promise<ReviewRequestStatus> {
    return this.tx(tenant, async (tx) => {
      const before = await this.status(tx, tenant, jobId);
      if (before.blocker) {
        throw new ApiError(409, before.blocker, BLOCKER_MESSAGES[before.blocker]);
      }
      const org = tenant.organizationId;
      const job = await this.jobs.load(tx, tenant, jobId);
      const [context] = await tx
        .select({
          organizationName: organizations.displayName,
          reviewUrl: organizationSettings.reviewUrl,
          email: customers.email,
        })
        .from(organizations)
        .innerJoin(organizationSettings, eq(organizationSettings.organizationId, organizations.id))
        .innerJoin(
          customers,
          and(eq(customers.organizationId, org), eq(customers.id, job.customer.id)),
        )
        .where(eq(organizations.id, org));
      const queued = await queueNotification(tx, {
        organizationId: org,
        template: 'review_request',
        eventType: 'review.request_email_requested',
        aggregateType: 'job',
        aggregateId: jobId,
        recipient: { email: context!.email, customerId: job.customer.id },
        customerConsent: true,
        entity: { type: 'job', id: jobId },
        payload: {
          organizationDisplayName: context!.organizationName,
          customerName: job.customer.name,
          reviewUrl: context!.reviewUrl,
          preferencesUrl: emailPreferencesUrl(
            this.config.publicUrl,
            this.config.authSecret,
            org,
            job.customer.id,
          ),
        },
      });
      const id = randomUUID();
      await tx.insert(reviewRequests).values({
        id,
        organizationId: org,
        jobId,
        customerId: job.customer.id,
        messageId: queued.messageId,
        requestedByUserId: tenant.userId,
      });
      await recordAuditEvent(tx, {
        organizationId: org,
        actor: { type: 'user', userId: tenant.userId },
        action: 'job.review_requested',
        entityType: 'job',
        entityId: jobId,
        request: currentRequestContext(),
        metadata: { customerId: job.customer.id, reviewRequestId: id, emailed: queued.queued },
      });
      return this.status(tx, tenant, jobId);
    });
  }

  private async status(
    tx: Transaction,
    tenant: TenantContext,
    jobId: string,
  ): Promise<ReviewRequestStatus> {
    const org = tenant.organizationId;
    // Loads under the caller's job visibility; a job they cannot see is a 404.
    const job = await this.jobs.load(tx, tenant, jobId);
    const [row] = await tx
      .select({
        id: reviewRequests.id,
        createdAt: reviewRequests.createdAt,
        userId: users.id,
        userName: users.name,
        recipientEmail: notificationMessages.recipientEmail,
        status: notificationMessages.status,
        suppressReason: notificationMessages.suppressReason,
      })
      .from(reviewRequests)
      .innerJoin(users, eq(users.id, reviewRequests.requestedByUserId))
      .innerJoin(
        notificationMessages,
        and(
          eq(notificationMessages.organizationId, org),
          eq(notificationMessages.id, reviewRequests.messageId),
        ),
      )
      .where(and(eq(reviewRequests.organizationId, org), eq(reviewRequests.jobId, jobId)));
    const [settings] = await tx
      .select({ reviewUrl: organizationSettings.reviewUrl })
      .from(organizationSettings)
      .where(eq(organizationSettings.organizationId, org));
    const [customer] = await tx
      .select({ email: customers.email })
      .from(customers)
      .where(and(eq(customers.organizationId, org), eq(customers.id, job.customer.id)));
    const blocker: ReviewRequestBlocker | null = row
      ? 'already_requested'
      : job.status !== 'completed'
        ? 'job_not_completed'
        : !settings?.reviewUrl
          ? 'no_review_link'
          : !customer?.email
            ? 'no_customer_email'
            : null;
    return {
      request: row
        ? {
            id: row.id,
            requestedAt: row.createdAt.toISOString(),
            requestedBy: { id: row.userId, name: row.userName },
            recipientEmail: row.recipientEmail,
            delivery: { status: row.status, suppressReason: row.suppressReason },
          }
        : null,
      blocker,
    };
  }
}
