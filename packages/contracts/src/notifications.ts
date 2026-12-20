import { z } from 'zod';
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_STATUSES,
  NOTIFICATION_SUPPRESS_REASONS,
  NOTIFICATION_TEMPLATES,
} from '@fsm/domain';
import { defineRoute } from './route.js';

export const NotificationPreferenceSchema = z
  .object({
    category: z.enum(NOTIFICATION_CATEGORIES),
    label: z.string(),
    description: z.string(),
    email: z.boolean(),
  })
  .meta({ id: 'NotificationPreference' });

export const NotificationPreferencesSchema = z
  .object({ preferences: z.array(NotificationPreferenceSchema) })
  .meta({ id: 'NotificationPreferences' });

export const UpdateNotificationPreferencesSchema = z
  .object({
    preferences: z
      .array(z.object({ category: z.enum(NOTIFICATION_CATEGORIES), email: z.boolean() }))
      .min(1)
      .max(NOTIFICATION_CATEGORIES.length),
  })
  .meta({ id: 'UpdateNotificationPreferences' });

export const NotificationSettingsSchema = z
  .object({
    /** Email customers when a visit is scheduled, moved or cancelled (NOT-002). Off by default. */
    customerVisitEmails: z.boolean(),
    /** Email customers a receipt after they send a web request form (REQ-006). On by default. */
    customerRequestEmails: z.boolean(),
    /** Customers may sign in to the portal with a link sent to their email (CUS-005). Off by default. */
    customerPortal: z.boolean(),
    /**
     * The organization's public review page, sent as-is to customers asked for a review after a
     * completed job (VIS-030). Null turns review requests off.
     */
    reviewUrl: z
      .url({ protocol: /^https$/, error: 'Use a full https:// link' })
      .max(500)
      .nullable(),
    /**
     * VIS-030: email the review link automatically this many days after a job is completed
     * (0 = as soon as it is completed). Null leaves review requests to staff. Applies only to
     * jobs completed after it was turned on, and needs a review link.
     */
    reviewRequestDelayDays: z.int().min(0).max(30).nullable(),
  })
  .meta({ id: 'NotificationSettings' });

/** Change only the switches sent; at least one. */
export const UpdateNotificationSettingsSchema = NotificationSettingsSchema.partial()
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'Send at least one setting',
  })
  .meta({ id: 'UpdateNotificationSettings' });

export const NotificationMessageSchema = z
  .object({
    id: z.uuid(),
    template: z.enum(NOTIFICATION_TEMPLATES),
    category: z.enum(NOTIFICATION_CATEGORIES).nullable(),
    recipient: z.object({
      email: z.string().nullable(),
      userId: z.uuid().nullable(),
      customerId: z.uuid().nullable(),
      name: z.string().nullable(),
    }),
    status: z.enum(NOTIFICATION_STATUSES),
    suppressReason: z.enum(NOTIFICATION_SUPPRESS_REASONS).nullable(),
    attempts: z.int(),
    lastError: z.string().nullable(),
    sentAt: z.iso.datetime({ offset: true }).nullable(),
    entity: z.object({ type: z.string(), id: z.uuid() }).nullable(),
    createdAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'NotificationMessage' });

export const NotificationListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** The `nextCursor` of the previous page. */
  cursor: z.uuid().optional(),
  status: z.enum(NOTIFICATION_STATUSES).optional(),
  template: z.enum(NOTIFICATION_TEMPLATES).optional(),
});

export type NotificationPreference = z.infer<typeof NotificationPreferenceSchema>;
export type NotificationMessage = z.infer<typeof NotificationMessageSchema>;
export type NotificationSettings = z.infer<typeof NotificationSettingsSchema>;
export type UpdateNotificationSettingsInput = z.infer<typeof UpdateNotificationSettingsSchema>;
export type NotificationListQuery = z.output<typeof NotificationListQuerySchema>;

export const notificationRoutes = {
  getPreferences: defineRoute({
    operationId: 'getMyNotificationPreferences',
    method: 'get',
    path: '/me/notification-preferences',
    summary: 'Which staff emails the current member receives in this organization (NOT-001)',
    tags: ['Notifications'],
    access: { kind: 'organization' },
    responses: { 200: NotificationPreferencesSchema },
  }),
  updatePreferences: defineRoute({
    operationId: 'updateMyNotificationPreferences',
    method: 'put',
    path: '/me/notification-preferences',
    summary: 'Turn staff email categories on or off for the current member',
    tags: ['Notifications'],
    access: { kind: 'organization' },
    request: { body: UpdateNotificationPreferencesSchema },
    responses: { 200: NotificationPreferencesSchema },
  }),
  getSettings: defineRoute({
    operationId: 'getNotificationSettings',
    method: 'get',
    path: '/settings/notifications',
    summary: 'Organization-wide notification switches (NOT-002)',
    tags: ['Notifications'],
    access: { kind: 'organization', permission: 'organization.settings.manage' },
    responses: { 200: NotificationSettingsSchema },
  }),
  updateSettings: defineRoute({
    operationId: 'updateNotificationSettings',
    method: 'put',
    path: '/settings/notifications',
    summary: 'Change organization-wide notification switches',
    tags: ['Notifications'],
    access: { kind: 'organization', permission: 'organization.settings.manage' },
    request: { body: UpdateNotificationSettingsSchema },
    responses: { 200: NotificationSettingsSchema },
  }),
  list: defineRoute({
    operationId: 'listNotificationMessages',
    method: 'get',
    path: '/notifications',
    summary: 'Delivery log of emails this organization sent or held back, newest first',
    tags: ['Notifications'],
    access: { kind: 'organization', permission: 'organization.settings.manage' },
    request: { query: NotificationListQuerySchema },
    responses: {
      200: z.object({ data: z.array(NotificationMessageSchema), nextCursor: z.uuid().nullable() }),
    },
  }),
  sendTest: defineRoute({
    operationId: 'sendTestNotification',
    method: 'post',
    path: '/notifications/test',
    summary: 'Email a test message to the current member to check delivery',
    tags: ['Notifications'],
    access: { kind: 'organization', permission: 'organization.settings.manage' },
    responses: { 202: NotificationMessageSchema },
  }),
} as const;
