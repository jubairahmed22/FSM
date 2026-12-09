import { z } from 'zod';
import { defineRoute } from './route.js';

export const MembershipSummarySchema = z
  .object({
    organizationId: z.uuid(),
    displayName: z.string(),
    slug: z.string(),
    role: z.object({ id: z.uuid(), name: z.string(), systemKey: z.string().nullable() }),
  })
  .meta({ id: 'MembershipSummary' });

export const MeSchema = z
  .object({
    user: z.object({
      id: z.uuid(),
      email: z.string(),
      name: z.string(),
      emailVerified: z.boolean(),
    }),
    memberships: z.array(MembershipSummarySchema),
  })
  .meta({ id: 'Me' });

export type Me = z.infer<typeof MeSchema>;

export const meRoutes = {
  get: defineRoute({
    operationId: 'getMe',
    method: 'get',
    path: '/me',
    summary: 'The signed-in user and the organizations they belong to',
    tags: ['Identity'],
    access: { kind: 'authenticated' },
    responses: { 200: MeSchema },
  }),
} as const;
