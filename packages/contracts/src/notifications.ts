import { z } from 'zod';
import { defineRoute } from './route.js';

// Mirrors @fsm/domain notifications; contracts stay free of the domain package.
export const NOTIFICATION_TEMPLATE_VALUES = [
  'invitation',
  'quote',
  'invoice',
  'share',
  'visit_staff',
  'visit_customer',
  'quote_response',
  'test',
] as const;
export const NOTIFICATION_CATEGORY_VALUES = ['schedule', 'quote_responses'] as const;
export const NOTIFICATION_STATUS_VALUES = ['queued', 'sent', 'failed', 'suppressed'] as const;

export const NotificationPreferenceSchema = z
  .object({
    category: z.enum(NOTIFICATION_CATEGORY_VALUES),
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
      .array(z.object({ category: z.enum(NOTIFICATION_CATEGORY_VALUES), email: z.boolean() }))
      .min(1)
      .max(NOTIFICATION_CATEGORY_VALUES.length),
  })
  .meta({ id: 'UpdateNotificationPreferences' });

export const NotificationSettingsSchema = z
  .object({
    /** Email customers when a visit is scheduled, moved or cancelled (NOT-002). Off by default. */
    customerVisitEmails: z.boolean(),
  })
  .meta({ id: 'NotificationSettings' });

export const NotificationMessageSchema = z
  .object({
    id: z.uuid(),
    template: z.enum(NOTIFICATION_TEMPLATE_VALUES),
    category: z.enum(NOTIFICATION_CATEGORY_VALUES).nullable(),
    recipient: z.object({
      email: z.string().nullable(),
      userId: z.uuid().nullable(),
      customerId: z.uuid().nullable(),
      name: z.string().nullable(),
    }),
    status: z.enum(NOTIFICATION_STATUS_VALUES),
    suppressReason: z.enum(['opted_out', 'no_address', 'disabled_by_organization']).nullable(),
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
  status: z.enum(NOTIFICATION_STATUS_VALUES).optional(),
  template: z.enum(NOTIFICATION_TEMPLATE_VALUES).optional(),
});

export type NotificationPreference = z.infer<typeof NotificationPreferenceSchema>;
export type NotificationMessage = z.infer<typeof NotificationMessageSchema>;
export type NotificationSettings = z.infer<typeof NotificationSettingsSchema>;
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
    request: { body: NotificationSettingsSchema },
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
