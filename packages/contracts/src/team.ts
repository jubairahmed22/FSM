import { z } from 'zod';
import { defineRoute } from './route.js';

export const RoleSummarySchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    systemKey: z.string().nullable(),
    description: z.string(),
    permissions: z.array(z.string()),
  })
  .meta({ id: 'RoleSummary' });

export const MemberSchema = z
  .object({
    id: z.uuid(),
    user: z.object({ id: z.uuid(), name: z.string(), email: z.string() }),
    role: z.object({ id: z.uuid(), name: z.string(), systemKey: z.string().nullable() }),
    status: z.enum(['active', 'deactivated']),
    joinedAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'Member' });

export type RoleSummary = z.infer<typeof RoleSummarySchema>;
export type Member = z.infer<typeof MemberSchema>;

export const teamRoutes = {
  listMembers: defineRoute({
    operationId: 'listMembers',
    method: 'get',
    path: '/members',
    summary: 'Team members of the current organization',
    tags: ['Team'],
    access: { kind: 'organization', permission: 'users.read' },
    responses: { 200: z.object({ data: z.array(MemberSchema) }) },
  }),
  listRoles: defineRoute({
    operationId: 'listRoles',
    method: 'get',
    path: '/roles',
    summary: 'Roles of the current organization with their permissions',
    tags: ['Team'],
    access: { kind: 'organization', permission: 'users.read' },
    responses: { 200: z.object({ data: z.array(RoleSummarySchema) }) },
  }),
} as const;
