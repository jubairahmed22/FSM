import { z } from 'zod';
import { WEBHOOK_DELIVERY_STATUSES, WEBHOOK_EVENT_TYPES, WEBHOOK_TEST_EVENT } from '@fsm/domain';
import { defineRoute } from './route.js';

/**
 * Outbound webhooks (VIS-032, PRD §9.4). Each event is sent as a JSON envelope
 * `{ id, type, schema_version, occurred_at, organization_id, data }` and signed with
 * `FSM-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "t.body">` (two v1 values while a
 * rotated secret overlaps). Retries reuse the event id, so consumers can ignore repeats.
 */
const EventTypes = z
  .array(z.enum(WEBHOOK_EVENT_TYPES))
  .min(1, 'Choose at least one event')
  .transform((v) => [...new Set(v)]);

const Url = z.string().trim().min(1, 'Enter the endpoint URL').max(2000);

export const CreateWebhookEndpointSchema = z
  .object({
    url: Url,
    description: z.string().trim().max(200).default(''),
    eventTypes: EventTypes,
  })
  .meta({ id: 'CreateWebhookEndpoint' });

export const UpdateWebhookEndpointSchema = z
  .object({
    url: Url,
    description: z.string().trim().max(200),
    eventTypes: EventTypes,
    enabled: z.boolean(),
  })
  .partial()
  .meta({ id: 'UpdateWebhookEndpoint' });

const DeliveryStatus = z.enum(WEBHOOK_DELIVERY_STATUSES);

export const WebhookEndpointSchema = z
  .object({
    id: z.uuid(),
    url: z.string(),
    description: z.string(),
    eventTypes: z.array(z.string()),
    enabled: z.boolean(),
    /** Last characters of the signing secret, to tell secrets apart. */
    secretHint: z.string(),
    secretRotatedAt: z.iso.datetime({ offset: true }).nullable(),
    /** While set, the rotated-out secret still signs alongside the new one. */
    previousSecretExpiresAt: z.iso.datetime({ offset: true }).nullable(),
    createdAt: z.iso.datetime({ offset: true }),
    deliveries: z.object({ pending: z.int(), failed: z.int(), succeeded: z.int() }),
    lastDelivery: z
      .object({ status: DeliveryStatus, at: z.iso.datetime({ offset: true }) })
      .nullable(),
  })
  .meta({ id: 'WebhookEndpoint' });

/** Returned once, when the secret is created or rotated; it cannot be read again. */
export const WebhookEndpointWithSecretSchema = z
  .object({ endpoint: WebhookEndpointSchema, secret: z.string() })
  .meta({ id: 'WebhookEndpointWithSecret' });

export const WebhookDeliverySchema = z
  .object({
    id: z.uuid(),
    endpointId: z.uuid(),
    endpointUrl: z.string(),
    eventId: z.uuid(),
    eventType: z.string(),
    status: DeliveryStatus,
    attempts: z.int(),
    maxAttempts: z.int(),
    nextAttemptAt: z.iso.datetime({ offset: true }).nullable(),
    lastAttemptAt: z.iso.datetime({ offset: true }).nullable(),
    lastStatusCode: z.int().nullable(),
    lastError: z.string().nullable(),
    deliveredAt: z.iso.datetime({ offset: true }).nullable(),
    replayCount: z.int(),
    createdAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'WebhookDelivery' });

export const WebhookDeliveryDetailSchema = WebhookDeliverySchema.extend({
  body: z.record(z.string(), z.unknown()),
  attemptLog: z.array(
    z.object({
      attempt: z.int(),
      attemptedAt: z.iso.datetime({ offset: true }),
      durationMs: z.int(),
      statusCode: z.int().nullable(),
      error: z.string().nullable(),
      responseExcerpt: z.string().nullable(),
    }),
  ),
}).meta({ id: 'WebhookDeliveryDetail' });

export const WebhookDeliveryQuerySchema = z.object({
  endpointId: z.uuid().optional(),
  status: DeliveryStatus.optional(),
  eventType: z.union([z.enum(WEBHOOK_EVENT_TYPES), z.literal(WEBHOOK_TEST_EVENT)]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** The `nextCursor` of the previous page. */
  cursor: z.uuid().optional(),
});

export type CreateWebhookEndpointInput = z.output<typeof CreateWebhookEndpointSchema>;
export type UpdateWebhookEndpointInput = z.output<typeof UpdateWebhookEndpointSchema>;
export type WebhookEndpoint = z.infer<typeof WebhookEndpointSchema>;
export type WebhookEndpointWithSecret = z.infer<typeof WebhookEndpointWithSecretSchema>;
export type WebhookDelivery = z.infer<typeof WebhookDeliverySchema>;
export type WebhookDeliveryDetail = z.infer<typeof WebhookDeliveryDetailSchema>;
export type WebhookDeliveryQuery = z.output<typeof WebhookDeliveryQuerySchema>;

const manage = { kind: 'organization', permission: 'integrations.manage' } as const;
const endpointParams = z.object({ endpointId: z.uuid() });
const deliveryParams = z.object({ deliveryId: z.uuid() });
const tags = ['Webhooks'];

export const webhookRoutes = {
  list: defineRoute({
    operationId: 'listWebhookEndpoints',
    method: 'get',
    path: '/webhooks',
    summary: 'Webhook endpoints with delivery counts (VIS-032)',
    tags,
    access: manage,
    responses: { 200: z.object({ data: z.array(WebhookEndpointSchema) }) },
  }),
  create: defineRoute({
    operationId: 'createWebhookEndpoint',
    method: 'post',
    path: '/webhooks',
    summary: 'Add an endpoint; the signing secret is returned once',
    tags,
    access: manage,
    request: { body: CreateWebhookEndpointSchema },
    responses: { 201: WebhookEndpointWithSecretSchema },
  }),
  get: defineRoute({
    operationId: 'getWebhookEndpoint',
    method: 'get',
    path: '/webhooks/{endpointId}',
    summary: 'One webhook endpoint',
    tags,
    access: manage,
    request: { params: endpointParams },
    responses: { 200: WebhookEndpointSchema },
  }),
  update: defineRoute({
    operationId: 'updateWebhookEndpoint',
    method: 'patch',
    path: '/webhooks/{endpointId}',
    summary: 'Change the URL, events or description, or pause and resume an endpoint',
    tags,
    access: manage,
    request: { params: endpointParams, body: UpdateWebhookEndpointSchema },
    responses: { 200: WebhookEndpointSchema },
  }),
  rotateSecret: defineRoute({
    operationId: 'rotateWebhookSecret',
    method: 'post',
    path: '/webhooks/{endpointId}/rotate-secret',
    summary: 'Issue a new signing secret; the old one keeps signing for 24 hours',
    tags,
    access: manage,
    request: { params: endpointParams },
    responses: { 200: WebhookEndpointWithSecretSchema },
  }),
  sendTest: defineRoute({
    operationId: 'sendWebhookTest',
    method: 'post',
    path: '/webhooks/{endpointId}/test',
    summary: 'Queue a webhook.test event to the endpoint',
    tags,
    access: manage,
    request: { params: endpointParams },
    responses: { 201: WebhookDeliverySchema },
  }),
  deliveries: defineRoute({
    operationId: 'listWebhookDeliveries',
    method: 'get',
    path: '/webhook-deliveries',
    summary: 'Delivery log, newest first, cursor-paginated',
    tags,
    access: manage,
    request: { query: WebhookDeliveryQuerySchema },
    responses: {
      200: z.object({ data: z.array(WebhookDeliverySchema), nextCursor: z.uuid().nullable() }),
    },
  }),
  delivery: defineRoute({
    operationId: 'getWebhookDelivery',
    method: 'get',
    path: '/webhook-deliveries/{deliveryId}',
    summary: 'One delivery with its signed body and every attempt',
    tags,
    access: manage,
    request: { params: deliveryParams },
    responses: { 200: WebhookDeliveryDetailSchema },
  }),
  replay: defineRoute({
    operationId: 'replayWebhookDelivery',
    method: 'post',
    path: '/webhook-deliveries/{deliveryId}/replay',
    summary: 'Send a delivery again with the same event id',
    tags,
    access: manage,
    request: { params: deliveryParams },
    responses: { 200: WebhookDeliverySchema },
  }),
} as const;
