import { z } from 'zod';
import {
  NOTIFICATION_STATUSES,
  NOTIFICATION_SUPPRESS_REASONS,
  REQUEST_STATUSES,
} from '@fsm/domain';
import { defineRoute } from './route.js';

export const REQUEST_SOURCES = [
  'phone',
  'email',
  'walk_in',
  'website',
  'referral',
  'public_form',
  'other',
] as const;
export const PREFERRED_WINDOWS = ['any', 'morning', 'afternoon', 'evening'] as const;

const IsoDate = z.iso.date();

const RequestFields = {
  customerId: z.uuid(),
  serviceLocationId: z.uuid().nullable(),
  serviceCategoryId: z.uuid().nullable(),
  title: z.string().trim().min(1, 'Describe the work in a few words').max(200),
  description: z.string().trim().max(10000),
  // Public form requests come only through the public endpoint.
  source: z.enum(REQUEST_SOURCES).exclude(['public_form']),
  preferredDate: IsoDate.nullable(),
  preferredWindow: z.enum(PREFERRED_WINDOWS),
  assigneeUserId: z.uuid().nullable(),
  /** When to chase this lead next, in the organization's calendar (REQ-005). */
  followUpOn: IsoDate.nullable(),
};

export const CreateRequestSchema = z
  .object({
    ...RequestFields,
    serviceLocationId: RequestFields.serviceLocationId.default(null),
    serviceCategoryId: RequestFields.serviceCategoryId.default(null),
    description: RequestFields.description.default(''),
    preferredDate: RequestFields.preferredDate.default(null),
    preferredWindow: RequestFields.preferredWindow.default('any'),
    assigneeUserId: RequestFields.assigneeUserId.default(null),
    followUpOn: RequestFields.followUpOn.default(null),
  })
  .meta({ id: 'CreateRequest' });

/** The customer cannot change; status changes go through the status route. */
export const UpdateRequestSchema = z
  .object(RequestFields)
  .omit({ customerId: true })
  .partial()
  .extend({ version: z.int().min(1) })
  .meta({ id: 'UpdateRequest' });

export const ChangeRequestStatusSchema = z
  .object({
    status: z.enum(REQUEST_STATUSES),
    version: z.int().min(1),
    /** Recorded in the audit log; required when declining, closing or reopening. */
    reason: z.string().trim().max(1000).optional(),
  })
  .meta({ id: 'ChangeRequestStatus' });

const Ref = z.object({ id: z.uuid(), name: z.string() });

export const RequestSummarySchema = z
  .object({
    id: z.uuid(),
    number: z.string(),
    title: z.string(),
    status: z.enum(REQUEST_STATUSES),
    source: z.enum(REQUEST_SOURCES),
    customer: Ref,
    serviceCategory: Ref.nullable(),
    assignee: Ref.nullable(),
    preferredDate: IsoDate.nullable(),
    preferredWindow: z.enum(PREFERRED_WINDOWS),
    followUpOn: IsoDate.nullable(),
    /** Open, with a follow-up date before today in the organization's timezone. */
    followUpOverdue: z.boolean(),
    createdAt: z.iso.datetime({ offset: true }),
    statusChangedAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'RequestSummary' });

export const RequestSchema = RequestSummarySchema.extend({
  description: z.string(),
  serviceLocation: z
    .object({ id: z.uuid(), label: z.string(), accessInstructions: z.string() })
    .nullable(),
  createdBy: Ref.nullable(),
  /** REQ-006: the receipt emailed after a web request form, newest attempt; null for others. */
  acknowledgement: z
    .object({
      status: z.enum(NOTIFICATION_STATUSES),
      suppressReason: z.enum(NOTIFICATION_SUPPRESS_REASONS).nullable(),
      sentAt: z.iso.datetime({ offset: true }).nullable(),
      queuedAt: z.iso.datetime({ offset: true }),
    })
    .nullable(),
  version: z.int(),
  updatedAt: z.iso.datetime({ offset: true }),
}).meta({ id: 'Request' });

export const RequestListQuerySchema = z.object({
  q: z.string().trim().max(100).optional().describe('Matches number, title or customer name'),
  status: z
    .enum(['open', 'all', ...REQUEST_STATUSES])
    .default('open')
    .describe('`open` is new, contacted, qualified and quoted'),
  assignee: z.union([z.literal('me'), z.literal('unassigned'), z.uuid()]).optional(),
  customerId: z.uuid().optional(),
  source: z.enum(REQUEST_SOURCES).optional(),
  followUp: z
    .enum(['due', 'overdue'])
    .optional()
    .describe(
      'Open requests whose follow-up is today or earlier (`due`) or before today (`overdue`)',
    ),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(100).optional().describe('The `nextCursor` of the previous page'),
});

export const RequestCountsSchema = z
  .object({
    byStatus: z.record(z.enum(REQUEST_STATUSES), z.int()),
    open: z.int(),
    unassignedOpen: z.int(),
    /** Open requests with a follow-up date today or earlier. */
    followUpsDue: z.int(),
    /** Open requests with a follow-up date before today. */
    followUpsOverdue: z.int(),
  })
  .meta({ id: 'RequestCounts' });

export type Request = z.infer<typeof RequestSchema>;
export type RequestSummary = z.infer<typeof RequestSummarySchema>;
export type RequestCounts = z.infer<typeof RequestCountsSchema>;
export type CreateRequestInput = z.output<typeof CreateRequestSchema>;
export type UpdateRequestInput = z.output<typeof UpdateRequestSchema>;
export type ChangeRequestStatusInput = z.output<typeof ChangeRequestStatusSchema>;
export type RequestListQuery = z.output<typeof RequestListQuerySchema>;

const read = { kind: 'organization', permission: 'request.read' } as const;
const update = { kind: 'organization', permission: 'request.update' } as const;
const params = z.object({ requestId: z.uuid() });

export const requestRoutes = {
  list: defineRoute({
    operationId: 'listRequests',
    method: 'get',
    path: '/requests',
    summary: 'Requests, newest first, with filters (REQ-002)',
    tags: ['Requests'],
    access: read,
    request: { query: RequestListQuerySchema },
    responses: {
      200: z.object({ data: z.array(RequestSummarySchema), nextCursor: z.string().nullable() }),
    },
  }),
  counts: defineRoute({
    operationId: 'countRequests',
    method: 'get',
    path: '/requests/counts',
    summary: 'Committed counts by status, for lists and the dashboard (REQ-002)',
    tags: ['Requests'],
    access: read,
    responses: { 200: RequestCountsSchema },
  }),
  create: defineRoute({
    operationId: 'createRequest',
    method: 'post',
    path: '/requests',
    summary: 'Create a request with the next request number (REQ-001)',
    tags: ['Requests'],
    access: { kind: 'organization', permission: 'request.create' },
    request: { body: CreateRequestSchema },
    responses: { 201: RequestSchema },
  }),
  get: defineRoute({
    operationId: 'getRequest',
    method: 'get',
    path: '/requests/{requestId}',
    summary: 'A request',
    tags: ['Requests'],
    access: read,
    request: { params },
    responses: { 200: RequestSchema },
    errors: [404],
  }),
  update: defineRoute({
    operationId: 'updateRequest',
    method: 'patch',
    path: '/requests/{requestId}',
    summary: 'Edit details or the assignee; 409 on a stale `version`',
    tags: ['Requests'],
    access: update,
    request: { params, body: UpdateRequestSchema },
    responses: { 200: RequestSchema },
    errors: [404, 409],
  }),
  changeStatus: defineRoute({
    operationId: 'changeRequestStatus',
    method: 'post',
    path: '/requests/{requestId}/status',
    summary:
      'Move a request through its lifecycle (PRD 7.1); reopening also needs `request.reopen`',
    tags: ['Requests'],
    access: update,
    request: { params, body: ChangeRequestStatusSchema },
    responses: { 200: RequestSchema },
    errors: [404, 409],
  }),
} as const;
