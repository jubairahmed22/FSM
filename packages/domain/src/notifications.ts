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
  test: 'Test email',
};

/** Staff notifications a member may turn off. Everything else is part of the job itself. */
export const NOTIFICATION_CATEGORIES = ['schedule', 'quote_responses'] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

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
] as const;
export type VisitNoticeKind = (typeof VISIT_NOTICE_KINDS)[number];

/** Customers hear about bookings, moves and cancellations; assignment changes are internal. */
export const CUSTOMER_VISIT_NOTICES: readonly VisitNoticeKind[] = [
  'scheduled',
  'rescheduled',
  'cancelled',
];
