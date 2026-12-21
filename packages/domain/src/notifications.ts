/**
 * NOT-001/NOT-002: notification templates, categories staff can opt out of, and delivery states.
 * Messages are queued after the change commits (outbox) and never block the request.
 */
export const NOTIFICATION_TEMPLATES = [
  'invitation',
  'quote',
  'invoice',
  'share',
  'visit_staff',
  'visit_customer',
  'quote_response',
  'request_acknowledgement',
  'portal_sign_in',
  'collaborator_invitation',
  'review_request',
  'refund_update',
  'payment_receipt',
  'payment_received',
  'new_request',
  'quote_approval',
  'collaborator_comment',
  'collaborator_reply',
  'test',
] as const;
export type NotificationTemplate = (typeof NOTIFICATION_TEMPLATES)[number];

export const NOTIFICATION_TEMPLATE_LABELS: Record<NotificationTemplate, string> = {
  invitation: 'Team invitation',
  quote: 'Quote sent to customer',
  invoice: 'Invoice sent to customer',
  share: 'Report or photos shared',
  visit_staff: 'Visit change for a technician',
  visit_customer: 'Visit confirmation for a customer',
  quote_response: 'Customer responded to a quote',
  request_acknowledgement: 'Web request received, to the customer',
  portal_sign_in: 'Customer portal sign-in link',
  collaborator_invitation: 'Project collaborator invitation',
  review_request: 'Review request to a customer',
  refund_update: 'Refund needs approval or did not go through',
  payment_receipt: 'Payment receipt to a customer',
  payment_received: 'Customer paid online, to the office',
  new_request: 'New web request, to the office',
  quote_approval: 'Quote waiting for internal approval',
  collaborator_comment: 'New team comments, to a project collaborator',
  collaborator_reply: 'Collaborator commented, to the person who invited them',
  test: 'Test email',
};

/** Staff notifications a member may turn off. Everything else is part of the job itself. */
export const NOTIFICATION_CATEGORIES = [
  'schedule',
  'quote_responses',
  'payments',
  'new_requests',
  'quote_approvals',
  'collaborator_comments',
] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

/**
 * Categories only some members can receive: the list a member sees leaves out the ones their
 * role never gets.
 */
export const NOTIFICATION_CATEGORY_PERMISSION: Partial<Record<NotificationCategory, string>> = {
  payments: 'payment.record',
  new_requests: 'request.update',
  quote_approvals: 'quote.approve_internal',
  collaborator_comments: 'collaborator.manage',
};

export const NOTIFICATION_CATEGORY_LABELS: Record<
  NotificationCategory,
  { label: string; description: string }
> = {
  schedule: {
    label: 'My schedule',
    description:
      'When I am put on a visit or taken off one, or a visit of mine moves or is cancelled.',
  },
  quote_responses: {
    label: 'Quote responses',
    description: 'When a customer approves, declines or asks for changes to a quote I created.',
  },
  payments: {
    label: 'Online payments',
    description: 'When a customer pays an invoice online. Sent to people who record payments.',
  },
  new_requests: {
    label: 'New web requests',
    description:
      'When a customer sends a request through the web form. Sent to people who triage requests.',
  },
  quote_approvals: {
    label: 'Quote approvals',
    description: 'When a colleague asks for a quote to be approved before it is sent.',
  },
  collaborator_comments: {
    label: 'Collaborator comments',
    description: 'When an outside collaborator I invited comments on a photo in their project.',
  },
};

export const NOTIFICATION_STATUSES = ['queued', 'sent', 'failed', 'suppressed'] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

/** Why a message was recorded but not sent (opt-outs are enforced before sending). */
export const NOTIFICATION_SUPPRESS_REASONS = [
  'opted_out',
  'no_address',
  'disabled_by_organization',
] as const;
export type NotificationSuppressReason = (typeof NOTIFICATION_SUPPRESS_REASONS)[number];

export const VISIT_NOTICE_KINDS = [
  'scheduled',
  'rescheduled',
  'unscheduled',
  'cancelled',
  'assigned',
  'unassigned',
  /** PRD 15.3: the day-before reminder to the customer, sent by the sweep. */
  'reminder',
] as const;
export type VisitNoticeKind = (typeof VISIT_NOTICE_KINDS)[number];

const STAFF_VISIT_LINES: Record<VisitNoticeKind, (job: string) => string> = {
  scheduled: (job) => `A visit for ${job} is booked.`,
  rescheduled: (job) => `A visit for ${job} has moved.`,
  unscheduled: (job) => `A visit for ${job} no longer has a time.`,
  cancelled: (job) => `A visit for ${job} was cancelled.`,
  assigned: (job) => `You were put on a visit for ${job}.`,
  unassigned: (job) => `You were taken off a visit for ${job}.`,
  reminder: (job) => `A reminder: a visit for ${job} is tomorrow.`,
};

/** SCH-002: the line a team member reads, in the email subject and in the app's alerts. */
export function staffVisitHeadline(kind: VisitNoticeKind, job: string): string {
  return STAFF_VISIT_LINES[kind](job);
}

/** Customers hear about bookings, moves and cancellations; assignment changes are internal. */
export const CUSTOMER_VISIT_NOTICES: readonly VisitNoticeKind[] = [
  'scheduled',
  'rescheduled',
  'cancelled',
];
