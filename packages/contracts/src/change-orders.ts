import { z } from 'zod';
import { DocumentLineInputSchema, DocumentLineSchema, QuoteTotalsSchema } from './quotes.js';
import { defineRoute } from './route.js';

const Instant = z.iso.datetime({ offset: true });
const Ref = z.object({ id: z.uuid(), name: z.string() });

export const CHANGE_ORDER_STATUSES = ['pending', 'approved', 'declined', 'cancelled'] as const;
export const CHANGE_ORDER_APPROVALS = ['customer', 'emergency_override'] as const;

/** JOB-007: additional work on a job, priced with the job's tax rate. */
export const CreateChangeOrderSchema = z
  .object({
    title: z.string().trim().min(1, 'Say what the extra work is').max(200),
    description: z.string().trim().max(5000).default(''),
    lines: z
      .array(DocumentLineInputSchema)
      .min(1, 'Add at least one line')
      .max(100, 'A change order can have up to 100 lines'),
  })
  .meta({ id: 'CreateChangeOrder' });

export const DecideChangeOrderSchema = z
  .discriminatedUnion('decision', [
    z.discriminatedUnion('approval', [
      z.object({
        decision: z.literal('approve'),
        approval: z.literal('customer'),
        /** Who approved and how, e.g. "Pat Lee, signed on site". */
        approverName: z.string().trim().min(1, 'Enter who approved it').max(200),
        note: z.string().trim().max(2000).default(''),
      }),
      z.object({
        decision: z.literal('approve'),
        approval: z.literal('emergency_override'),
        /** Required: why the work could not wait for the customer. */
        note: z.string().trim().min(1, 'Give the reason for the emergency override').max(2000),
      }),
    ]),
    z.object({
      decision: z.literal('decline'),
      note: z.string().trim().max(2000).default(''),
    }),
    z.object({ decision: z.literal('cancel') }),
  ])
  .and(z.object({ version: z.int().min(1) }))
  .meta({ id: 'DecideChangeOrder' });

export const ChangeOrderSchema = z
  .object({
    id: z.uuid(),
    jobId: z.uuid(),
    number: z.int(),
    title: z.string(),
    description: z.string(),
    lines: z.array(DocumentLineSchema.omit({ id: true })),
    totals: QuoteTotalsSchema,
    status: z.enum(CHANGE_ORDER_STATUSES),
    approval: z.enum(CHANGE_ORDER_APPROVALS).nullable(),
    approverName: z.string().nullable(),
    /** Emergency reason, decline reason or approval note. */
    decisionNote: z.string(),
    decidedAt: Instant.nullable(),
    decidedBy: Ref.nullable(),
    createdBy: Ref.nullable(),
    createdAt: Instant,
    version: z.int(),
  })
  .meta({ id: 'ChangeOrder' });

export type ChangeOrder = z.infer<typeof ChangeOrderSchema>;
export type CreateChangeOrderInput = z.output<typeof CreateChangeOrderSchema>;
export type DecideChangeOrderInput = z.output<typeof DecideChangeOrderSchema>;

const jobParams = z.object({ jobId: z.uuid() });
const params = z.object({ jobId: z.uuid(), changeOrderId: z.uuid() });
const write = { kind: 'organization', permission: 'job.update' } as const;

export const changeOrderRoutes = {
  list: defineRoute({
    operationId: 'listChangeOrders',
    method: 'get',
    path: '/jobs/{jobId}/change-orders',
    summary: 'Change orders on a job, newest first (JOB-007)',
    tags: ['Jobs'],
    access: { kind: 'organization', permission: 'job.read' },
    request: { params: jobParams },
    responses: { 200: z.object({ data: z.array(ChangeOrderSchema) }) },
    errors: [404],
  }),
  create: defineRoute({
    operationId: 'createChangeOrder',
    method: 'post',
    path: '/jobs/{jobId}/change-orders',
    summary: 'Describe and price additional work; it waits for approval (JOB-007)',
    tags: ['Jobs'],
    access: write,
    request: { params: jobParams, body: CreateChangeOrderSchema },
    responses: { 201: ChangeOrderSchema },
    errors: [404, 409],
  }),
  decide: defineRoute({
    operationId: 'decideChangeOrder',
    method: 'post',
    path: '/jobs/{jobId}/change-orders/{changeOrderId}/decision',
    summary:
      'Approve (customer approval or recorded emergency override), decline or cancel; approval adds the lines to the job (JOB-007)',
    tags: ['Jobs'],
    access: write,
    request: { params, body: DecideChangeOrderSchema },
    responses: { 200: ChangeOrderSchema },
    errors: [404, 409],
  }),
};
