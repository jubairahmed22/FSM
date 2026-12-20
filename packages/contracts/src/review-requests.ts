import { z } from 'zod';
import { NOTIFICATION_STATUSES, NOTIFICATION_SUPPRESS_REASONS } from '@fsm/domain';
import { defineRoute } from './route.js';

/**
 * Review requests (VIS-030, PRD v1.1 C.5.9): after a completed job the business may ask the
 * customer once for a review. Every customer gets the same direct link to the organization's
 * review page; nothing asks first whether they were happy, and nothing offers a reward.
 */
const Instant = z.iso.datetime({ offset: true });

export const REVIEW_REQUEST_BLOCKERS = [
  'job_not_completed',
  'no_review_link',
  'no_customer_email',
  'already_requested',
] as const;

export const ReviewRequestStatusSchema = z
  .object({
    request: z
      .object({
        id: z.uuid(),
        requestedAt: Instant,
        /** Null when the request went out automatically after completion. */
        requestedBy: z.object({ id: z.uuid(), name: z.string() }).nullable(),
        automatic: z.boolean(),
        recipientEmail: z.string().nullable(),
        delivery: z.object({
          status: z.enum(NOTIFICATION_STATUSES),
          suppressReason: z.enum(NOTIFICATION_SUPPRESS_REASONS).nullable(),
        }),
      })
      .nullable(),
    /** Why a request cannot be sent now; null when it can. */
    blocker: z.enum(REVIEW_REQUEST_BLOCKERS).nullable(),
    /**
     * When the request will go out automatically, if the business turned that on and this job
     * qualifies; null otherwise. Staff can still send it sooner.
     */
    scheduledFor: Instant.nullable(),
  })
  .meta({ id: 'ReviewRequestStatus' });

export type ReviewRequestStatus = z.infer<typeof ReviewRequestStatusSchema>;
export type ReviewRequestBlocker = (typeof REVIEW_REQUEST_BLOCKERS)[number];

const params = z.object({ jobId: z.uuid() });

export const reviewRequestRoutes = {
  get: defineRoute({
    operationId: 'getReviewRequest',
    method: 'get',
    path: '/jobs/{jobId}/review-request',
    summary: 'Whether the customer was asked for a review after this job, and how it was delivered',
    tags: ['Jobs'],
    access: { kind: 'organization', anyPermission: ['job.read', 'job.read_assigned'] },
    request: { params },
    responses: { 200: ReviewRequestStatusSchema },
    errors: [404],
  }),
  send: defineRoute({
    operationId: 'sendReviewRequest',
    method: 'post',
    path: '/jobs/{jobId}/review-request',
    summary:
      'Email the customer the organization’s review link, once per completed job; opted-out customers are not emailed (VIS-030)',
    tags: ['Jobs'],
    access: { kind: 'organization', permission: 'job.update' },
    request: { params },
    responses: { 200: ReviewRequestStatusSchema },
    errors: [404, 409],
  }),
};
