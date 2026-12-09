import { z } from 'zod';
import { defineRoute } from './route.js';

/** Raw invitation token from the emailed link: 32 random bytes, base64url. */
const InvitationTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Invalid invitation link');

export const InvitationSchema = z
  .object({
    id: z.uuid(),
    email: z.string(),
    role: z.object({ id: z.uuid(), name: z.string() }),
    invitedBy: z.object({ id: z.uuid(), name: z.string() }),
    status: z.enum(['pending', 'expired', 'accepted', 'revoked']),
    expiresAt: z.iso.datetime({ offset: true }),
    createdAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'Invitation' });

export const CreateInvitationSchema = z
  .object({
    email: z
      .email()
      .max(254)
      .transform((v) => v.toLowerCase()),
    roleId: z.uuid(),
  })
  .meta({ id: 'CreateInvitation' });

export const InvitationPreviewSchema = z
  .object({
    organizationDisplayName: z.string(),
    roleName: z.string(),
    inviterName: z.string(),
    email: z.string(),
    status: z.enum(['pending', 'expired', 'accepted', 'revoked']),
  })
  .meta({ id: 'InvitationPreview' });

export const AcceptInvitationSchema = z
  .object({ token: InvitationTokenSchema })
  .meta({ id: 'AcceptInvitation' });

export type Invitation = z.infer<typeof InvitationSchema>;
export type CreateInvitationInput = z.infer<typeof CreateInvitationSchema>;
export type InvitationPreview = z.infer<typeof InvitationPreviewSchema>;

const InvitationIdParams = z.object({ invitationId: z.uuid() });

export const invitationRoutes = {
  list: defineRoute({
    operationId: 'listInvitations',
    method: 'get',
    path: '/invitations',
    summary: 'Open invitations of the current organization (ORG-003)',
    tags: ['Team'],
    access: { kind: 'organization', permission: 'users.read' },
    responses: { 200: z.object({ data: z.array(InvitationSchema) }) },
  }),
  create: defineRoute({
    operationId: 'createInvitation',
    method: 'post',
    path: '/invitations',
    summary: 'Invite someone by email with a role; replaces any open invitation to that address',
    tags: ['Team'],
    access: { kind: 'organization', permission: 'users.invite' },
    request: { body: CreateInvitationSchema },
    responses: { 201: InvitationSchema },
    errors: [409],
  }),
  resend: defineRoute({
    operationId: 'resendInvitation',
    method: 'post',
    path: '/invitations/{invitationId}/resend',
    summary: 'Send a fresh link and restart the expiry; the previous link stops working',
    tags: ['Team'],
    access: { kind: 'organization', permission: 'users.invite' },
    request: { params: InvitationIdParams },
    responses: { 200: InvitationSchema },
    errors: [404, 409],
  }),
  revoke: defineRoute({
    operationId: 'revokeInvitation',
    method: 'post',
    path: '/invitations/{invitationId}/revoke',
    summary: 'Revoke an open invitation',
    tags: ['Team'],
    access: { kind: 'organization', permission: 'users.invite' },
    request: { params: InvitationIdParams },
    responses: { 200: InvitationSchema },
    errors: [404, 409],
  }),
  preview: defineRoute({
    operationId: 'previewInvitation',
    method: 'post',
    path: '/invitations/preview',
    summary: 'What an invitation link is for, so the invitee can decide before signing in',
    tags: ['Team'],
    access: { kind: 'public' },
    request: { body: AcceptInvitationSchema },
    responses: { 200: InvitationPreviewSchema },
    errors: [404],
  }),
  accept: defineRoute({
    operationId: 'acceptInvitation',
    method: 'post',
    path: '/invitations/accept',
    summary: 'Join the organization; the signed-in email must match the invitation',
    tags: ['Team'],
    access: { kind: 'authenticated' },
    request: { body: AcceptInvitationSchema },
    responses: { 200: z.object({ organizationId: z.uuid() }) },
    errors: [404, 409],
  }),
} as const;
