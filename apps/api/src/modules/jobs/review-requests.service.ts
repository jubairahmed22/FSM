import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ReviewRequestBlocker, ReviewRequestStatus } from '@fsm/contracts';
import {
  and,
  customers,
  eq,
  jobs,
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
 * Queues the review email for one job and records the request: the single path for staff and
 * for automatic requests, so both are suppressed, logged and audited the same way. The caller
 * has checked the job may be asked.
 */
export async function queueReviewRequest(
  tx: Transaction,
  config: Pick<AppConfig, 'publicUrl' | 'authSecret'>,
  input: {
    organizationId: string;
    jobId: string;
    customerId: string;
    /** Null for an automatic request. */
    requestedByUserId: string | null;
  },
): Promise<{ id: string; emailed: boolean }> {
  const org = input.organizationId;
  const [context] = await tx
    .select({
      organizationName: organizations.displayName,
      reviewUrl: organizationSettings.reviewUrl,
      email: customers.email,
      customerName: customers.displayName,
    })
    .from(organizations)
    .innerJoin(organizationSettings, eq(organizationSettings.organizationId, organizations.id))
    .innerJoin(
      customers,
      and(eq(customers.organizationId, org), eq(customers.id, input.customerId)),
    )
    .where(eq(organizations.id, org));
  const queued = await queueNotification(tx, {
    organizationId: org,
    template: 'review_request',
    eventType: 'review.request_email_requested',
    aggregateType: 'job',
    aggregateId: input.jobId,
    recipient: { email: context!.email, customerId: input.customerId },
    customerConsent: true,
    entity: { type: 'job', id: input.jobId },
    payload: {
      organizationDisplayName: context!.organizationName,
      customerName: context!.customerName,
      reviewUrl: context!.reviewUrl,
      preferencesUrl: emailPreferencesUrl(
        config.publicUrl,
        config.authSecret,
        org,
        input.customerId,
      ),
    },
  });
  const id = randomUUID();
  await tx.insert(reviewRequests).values({
    id,
    organizationId: org,
    jobId: input.jobId,
    customerId: input.customerId,
    messageId: queued.messageId,
    requestedByUserId: input.requestedByUserId,
  });
  await recordAuditEvent(tx, {
    organizationId: org,
    actor: input.requestedByUserId
      ? { type: 'user', userId: input.requestedByUserId }
      : { type: 'system' },
    action: 'job.review_requested',
    entityType: 'job',
    entityId: input.jobId,
    request: input.requestedByUserId ? currentRequestContext() : undefined,
    metadata: {
      customerId: input.customerId,
      reviewRequestId: id,
      emailed: queued.queued,
      automatic: input.requestedByUserId === null,
    },
  });
  return { id, emailed: queued.queued };
}

/**
 * Sends the automatic review request for one job if it still qualifies. The job row is locked
 * first, so two sweeps running at once send it only once.
 */
export async function sendAutomaticReviewRequest(
  tx: Transaction,
  config: Pick<AppConfig, 'publicUrl' | 'authSecret'>,
  organizationId: string,
  jobId: string,
): Promise<boolean> {
  const [job] = await tx
    .select({ customerId: jobs.customerId, status: jobs.status })
    .from(jobs)
    .where(and(eq(jobs.organizationId, organizationId), eq(jobs.id, jobId)))
    .for('update');
  if (job?.status !== 'completed') return false;
  const [existing] = await tx
    .select({ id: reviewRequests.id })
    .from(reviewRequests)
    .where(and(eq(reviewRequests.organizationId, organizationId), eq(reviewRequests.jobId, jobId)));
  if (existing) return false;
  const [settings] = await tx
    .select({
      reviewUrl: organizationSettings.reviewUrl,
      delay: organizationSettings.reviewRequestDelayDays,
    })
    .from(organizationSettings)
    .where(eq(organizationSettings.organizationId, organizationId));
  if (!settings?.reviewUrl || settings.delay === null) return false;
  await queueReviewRequest(tx, config, {
    organizationId,
    jobId,
    customerId: job.customerId,
    requestedByUserId: null,
  });
  return true;
}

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
      const job = await this.jobs.load(tx, tenant, jobId);
      await queueReviewRequest(tx, this.config, {
        organizationId: tenant.organizationId,
        jobId,
        customerId: job.customer.id,
        requestedByUserId: tenant.userId,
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
      .leftJoin(users, eq(users.id, reviewRequests.requestedByUserId))
      .innerJoin(
        notificationMessages,
        and(
          eq(notificationMessages.organizationId, org),
          eq(notificationMessages.id, reviewRequests.messageId),
        ),
      )
      .where(and(eq(reviewRequests.organizationId, org), eq(reviewRequests.jobId, jobId)));
    const [settings] = await tx
      .select({
        reviewUrl: organizationSettings.reviewUrl,
        delay: organizationSettings.reviewRequestDelayDays,
        autoSince: organizationSettings.reviewRequestsAutoSince,
      })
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
    // When the automatic request will go out: completion time plus the delay, for jobs completed
    // after automatic requests were turned on. The sweep runs every few minutes after that.
    let scheduledFor: string | null = null;
    if (!blocker && settings?.delay != null && settings.autoSince) {
      const [completed] = await tx
        .select({ at: jobs.statusChangedAt })
        .from(jobs)
        .where(and(eq(jobs.organizationId, org), eq(jobs.id, jobId)));
      if (completed && completed.at >= settings.autoSince) {
        // Whole days in UTC, as the sweep's `make_interval(days => …)` counts them.
        scheduledFor = new Date(completed.at.getTime() + settings.delay * 86_400_000).toISOString();
      }
    }
    return {
      scheduledFor,
      request: row
        ? {
            id: row.id,
            requestedAt: row.createdAt.toISOString(),
            requestedBy: row.userId ? { id: row.userId, name: row.userName! } : null,
            automatic: row.userId === null,
            recipientEmail: row.recipientEmail,
            delivery: { status: row.status, suppressReason: row.suppressReason },
          }
        : null,
      blocker,
    };
  }
}
