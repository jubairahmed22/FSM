import { z } from 'zod';
import { COLLABORATOR_CAPABILITIES, COLLABORATOR_STATUSES } from '@fsm/domain';
import { defineRoute } from './route.js';

/**
 * External project collaborators (VIS-020, PRD v1.1 C.5.8). Staff invite an email address to one
 * project with explicit capabilities; the invitee accepts with their own account and then reaches
 * only that project through the `/collaborations` routes, which check the invitation on every
 * request, so removal takes effect at once.
 */
const Instant = z.iso.datetime({ offset: true });
const Capabilities = z.array(z.enum(COLLABORATOR_CAPABILITIES)).transform((v) => [...new Set(v)]);

export const CreateCollaboratorSchema = z
  .object({
    email: z.email('Enter an email address').transform((v) => v.trim().toLowerCase()),
    name: z.string().trim().min(1, 'Enter their name').max(120),
    capabilities: Capabilities.default([]),
    /** Access ends at this time; null keeps it until removed. */
    accessExpiresAt: Instant.nullable().default(null),
  })
  .meta({ id: 'CreateCollaborator' });

export const UpdateCollaboratorSchema = z
  .object({ capabilities: Capabilities, accessExpiresAt: Instant.nullable() })
  .partial()
  .meta({ id: 'UpdateCollaborator' });

export const CollaboratorSchema = z
  .object({
    id: z.uuid(),
    projectId: z.uuid(),
    email: z.string(),
    name: z.string(),
    capabilities: z.array(z.enum(COLLABORATOR_CAPABILITIES)),
    status: z.enum(COLLABORATOR_STATUSES),
    invitedBy: z.object({ id: z.uuid(), name: z.string() }),
    invitationExpiresAt: Instant,
    acceptedAt: Instant.nullable(),
    accessExpiresAt: Instant.nullable(),
    revokedAt: Instant.nullable(),
    lastAccessAt: Instant.nullable(),
    createdAt: Instant,
  })
  .meta({ id: 'Collaborator' });

/** The invitation link is returned when it is issued, so staff can also send it themselves. */
export const CollaboratorInvitationSchema = z
  .object({ collaborator: CollaboratorSchema, inviteUrl: z.string() })
  .meta({ id: 'CollaboratorInvitation' });

export const CollaborationTokenSchema = z
  .object({ token: z.string().min(20).max(100) })
  .meta({ id: 'CollaborationToken' });

export const CollaborationPreviewSchema = z
  .object({
    organizationName: z.string(),
    projectName: z.string(),
    inviterName: z.string(),
    email: z.string(),
    capabilities: z.array(z.enum(COLLABORATOR_CAPABILITIES)),
    status: z.enum(COLLABORATOR_STATUSES),
  })
  .meta({ id: 'CollaborationPreview' });

export const CollaborationSummarySchema = z
  .object({
    id: z.uuid(),
    organizationName: z.string(),
    projectName: z.string(),
    capabilities: z.array(z.enum(COLLABORATOR_CAPABILITIES)),
    accessExpiresAt: Instant.nullable(),
  })
  .meta({ id: 'CollaborationSummary' });

export const CollaborationPhotoSchema = z
  .object({
    id: z.uuid(),
    caption: z.string(),
    capturedAt: Instant.nullable(),
    uploadedAt: Instant.nullable(),
    status: z.enum(['processing', 'ready', 'failed']),
    /** A short-lived preview URL; null while processing or while a blurred copy is prepared. */
    imageUrl: z.string().nullable(),
    width: z.int().nullable(),
    height: z.int().nullable(),
    uploadedByYou: z.boolean(),
    commentCount: z.int(),
  })
  .meta({ id: 'CollaborationPhoto' });

export const CollaborationSchema = CollaborationSummarySchema.extend({
  you: z.object({ name: z.string(), email: z.string() }),
  /** Whether you get an email when the team comments on a photo here (at most one an hour). */
  commentEmails: z.boolean(),
  photos: z.array(CollaborationPhotoSchema),
}).meta({ id: 'Collaboration' });

export const CollaborationPreferencesSchema = z
  .object({ commentEmails: z.boolean() })
  .meta({ id: 'CollaborationPreferences' });

export const CollaborationCommentSchema = z
  .object({
    id: z.uuid(),
    mediaId: z.uuid().nullable(),
    body: z.string(),
    /** Staff appear under the organization's name; collaborators under their own. */
    author: z.object({ name: z.string(), kind: z.enum(['you', 'team', 'collaborator']) }),
    createdAt: Instant,
  })
  .meta({ id: 'CollaborationComment' });

export const CollaborationCommentQuerySchema = z.object({ mediaId: z.uuid() });

export const CreateCollaborationCommentSchema = z
  .object({
    mediaId: z.uuid(),
    body: z.string().trim().min(1, 'Write a comment').max(5000),
  })
  .meta({ id: 'CreateCollaborationComment' });

export const CreateCollaborationUploadSchema = z
  .object({
    id: z.uuid().optional(),
    fileName: z.string().trim().min(1).max(255),
    contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/heic']),
    sizeBytes: z.int().min(1),
    checksumSha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/, 'Send the SHA-256 checksum as 64 lowercase hex characters'),
    caption: z.string().trim().max(2000).default(''),
    capturedAt: Instant.nullable().default(null),
  })
  .meta({ id: 'CreateCollaborationUpload' });

export const CollaborationUploadSchema = z
  .object({
    photo: CollaborationPhotoSchema,
    upload: z
      .object({
        url: z.string(),
        method: z.literal('PUT'),
        headers: z.record(z.string(), z.string()),
        expiresAt: Instant,
      })
      .nullable(),
  })
  .meta({ id: 'CollaborationUpload' });

export type CreateCollaboratorInput = z.output<typeof CreateCollaboratorSchema>;
export type UpdateCollaboratorInput = z.output<typeof UpdateCollaboratorSchema>;
export type Collaborator = z.infer<typeof CollaboratorSchema>;
export type CollaboratorInvitation = z.infer<typeof CollaboratorInvitationSchema>;
export type CollaborationPreview = z.infer<typeof CollaborationPreviewSchema>;
export type CollaborationSummary = z.infer<typeof CollaborationSummarySchema>;
export type Collaboration = z.infer<typeof CollaborationSchema>;
export type CollaborationPhoto = z.infer<typeof CollaborationPhotoSchema>;
export type CollaborationComment = z.infer<typeof CollaborationCommentSchema>;
export type CreateCollaborationCommentInput = z.output<typeof CreateCollaborationCommentSchema>;
export type CreateCollaborationUploadInput = z.output<typeof CreateCollaborationUploadSchema>;
export type CollaborationUpload = z.infer<typeof CollaborationUploadSchema>;
export type CollaborationPreferences = z.infer<typeof CollaborationPreferencesSchema>;

const manage = { kind: 'organization', permission: 'collaborator.manage' } as const;
const signedIn = { kind: 'authenticated' } as const;
const projectParams = z.object({ projectId: z.uuid() });
const collaboratorParams = z.object({ collaboratorId: z.uuid() });
const collaborationParams = z.object({ collaborationId: z.uuid() });
const staffTags = ['Project collaborators'];
const tags = ['Collaborations'];

export const collaboratorRoutes = {
  list: defineRoute({
    operationId: 'listProjectCollaborators',
    method: 'get',
    path: '/projects/{projectId}/collaborators',
    summary: 'External collaborators of a project, including removed ones (VIS-020)',
    tags: staffTags,
    access: manage,
    request: { params: projectParams },
    responses: { 200: z.object({ data: z.array(CollaboratorSchema) }) },
  }),
  create: defineRoute({
    operationId: 'inviteProjectCollaborator',
    method: 'post',
    path: '/projects/{projectId}/collaborators',
    summary: 'Invite an outside person to this project with chosen capabilities',
    tags: staffTags,
    access: manage,
    request: { params: projectParams, body: CreateCollaboratorSchema },
    responses: { 201: CollaboratorInvitationSchema },
  }),
  update: defineRoute({
    operationId: 'updateProjectCollaborator',
    method: 'patch',
    path: '/project-collaborators/{collaboratorId}',
    summary: 'Change a collaborator’s capabilities or access end',
    tags: staffTags,
    access: manage,
    request: { params: collaboratorParams, body: UpdateCollaboratorSchema },
    responses: { 200: CollaboratorSchema },
  }),
  resend: defineRoute({
    operationId: 'resendProjectCollaboratorInvitation',
    method: 'post',
    path: '/project-collaborators/{collaboratorId}/resend',
    summary: 'Issue a fresh invitation link (the old one stops working)',
    tags: staffTags,
    access: manage,
    request: { params: collaboratorParams },
    responses: { 200: CollaboratorInvitationSchema },
  }),
  revoke: defineRoute({
    operationId: 'removeProjectCollaborator',
    method: 'post',
    path: '/project-collaborators/{collaboratorId}/revoke',
    summary: 'Remove a collaborator; their next request is refused',
    tags: staffTags,
    access: manage,
    request: { params: collaboratorParams },
    responses: { 200: CollaboratorSchema },
  }),
  preview: defineRoute({
    operationId: 'previewCollaboration',
    method: 'post',
    path: '/collaborations/preview',
    summary: 'What an invitation link is for (public)',
    tags,
    access: { kind: 'public' },
    request: { body: CollaborationTokenSchema },
    responses: { 200: CollaborationPreviewSchema },
  }),
  accept: defineRoute({
    operationId: 'acceptCollaboration',
    method: 'post',
    path: '/collaborations/accept',
    summary: 'Accept an invitation as the signed-in user it was sent to',
    tags,
    access: signedIn,
    request: { body: CollaborationTokenSchema },
    responses: { 200: CollaborationSummarySchema },
  }),
  mine: defineRoute({
    operationId: 'listMyCollaborations',
    method: 'get',
    path: '/collaborations',
    summary: 'Projects shared with the signed-in user',
    tags,
    access: signedIn,
    responses: { 200: z.object({ data: z.array(CollaborationSummarySchema) }) },
  }),
  get: defineRoute({
    operationId: 'getCollaboration',
    method: 'get',
    path: '/collaborations/{collaborationId}',
    summary: 'The shared project: its photos and what you may do',
    tags,
    access: signedIn,
    request: { params: collaborationParams },
    responses: { 200: CollaborationSchema },
  }),
  updatePreferences: defineRoute({
    operationId: 'updateCollaborationPreferences',
    method: 'put',
    path: '/collaborations/{collaborationId}/preferences',
    summary: 'Turn the emails about new team comments on or off',
    tags,
    access: signedIn,
    request: { params: collaborationParams, body: CollaborationPreferencesSchema },
    responses: { 200: CollaborationPreferencesSchema },
  }),
  comments: defineRoute({
    operationId: 'listCollaborationComments',
    method: 'get',
    path: '/collaborations/{collaborationId}/comments',
    summary: 'Comments on one photo (needs the comment capability)',
    tags,
    access: signedIn,
    request: { params: collaborationParams, query: CollaborationCommentQuerySchema },
    responses: { 200: z.object({ data: z.array(CollaborationCommentSchema) }) },
  }),
  comment: defineRoute({
    operationId: 'createCollaborationComment',
    method: 'post',
    path: '/collaborations/{collaborationId}/comments',
    summary: 'Comment on a photo (needs the comment capability)',
    tags,
    access: signedIn,
    request: { params: collaborationParams, body: CreateCollaborationCommentSchema },
    responses: { 201: CollaborationCommentSchema },
  }),
  upload: defineRoute({
    operationId: 'createCollaborationUpload',
    method: 'post',
    path: '/collaborations/{collaborationId}/uploads',
    summary: 'Start a photo upload (needs the upload capability)',
    tags,
    access: signedIn,
    request: { params: collaborationParams, body: CreateCollaborationUploadSchema },
    responses: { 201: CollaborationUploadSchema },
  }),
  completeUpload: defineRoute({
    operationId: 'completeCollaborationUpload',
    method: 'post',
    path: '/collaborations/{collaborationId}/uploads/{mediaId}/complete',
    summary: 'Confirm a photo upload',
    tags,
    access: signedIn,
    request: { params: collaborationParams.extend({ mediaId: z.uuid() }) },
    responses: { 200: CollaborationPhotoSchema },
  }),
} as const;
