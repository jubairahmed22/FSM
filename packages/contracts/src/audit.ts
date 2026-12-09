import { z } from 'zod';
import { defineRoute } from './route.js';

export const AuditEventSchema = z
  .object({
    id: z.uuid(),
    occurredAt: z.iso.datetime({ offset: true }),
    action: z.string(),
    entityType: z.string(),
    entityId: z.uuid().nullable(),
    actor: z.object({
      type: z.enum(['user', 'system', 'customer']),
      userId: z.uuid().nullable(),
      name: z.string().nullable(),
    }),
    requestId: z.string().nullable(),
    metadata: z.record(z.string(), z.unknown()),
  })
  .meta({ id: 'AuditEvent' });

export const AuditEventQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** The `nextCursor` of the previous page. */
  cursor: z.uuid().optional(),
  action: z
    .string()
    .regex(/^[a-z_]+(\.[a-z_]+)*$/)
    .optional()
    .describe('Exact action, or a prefix ending without a dot, e.g. "invitation"'),
  entityType: z
    .string()
    .regex(/^[a-z_]+$/)
    .optional(),
  entityId: z.uuid().optional(),
});

export type AuditEvent = z.infer<typeof AuditEventSchema>;
export type AuditEventQuery = z.output<typeof AuditEventQuerySchema>;

export const auditRoutes = {
  list: defineRoute({
    operationId: 'listAuditEvents',
    method: 'get',
    path: '/audit-events',
    summary: 'Organization audit log, newest first, cursor-paginated (PLAT-008)',
    tags: ['Audit'],
    access: { kind: 'organization', permission: 'audit.read' },
    request: { query: AuditEventQuerySchema },
    responses: {
      200: z.object({ data: z.array(AuditEventSchema), nextCursor: z.uuid().nullable() }),
    },
  }),
} as const;
