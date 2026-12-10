import { z } from 'zod';
import {
  JOB_STATUSES,
  MEDIA_CATEGORIES,
  MEDIA_CONTENT_TYPES,
  MEDIA_KINDS,
  MEDIA_LOCATION_SOURCES,
  MEDIA_STATUSES,
} from '@fsm/domain';
import { TimelineEntrySchema } from './customers.js';
import { defineRoute } from './route.js';

const Instant = z.iso.datetime({ offset: true });
const Ref = z.object({ id: z.uuid(), name: z.string() });
const Version = z.int().min(1);
const contentTypes = Object.keys(MEDIA_CONTENT_TYPES) as [
  keyof typeof MEDIA_CONTENT_TYPES,
  ...(keyof typeof MEDIA_CONTENT_TYPES)[],
];

const LabelName = z.string().trim().min(1).max(50);

// ---- Work Projects (PRD v1.1 Appendix C.1, C.4) ------------------------------------------------

export const CreateProjectSchema = z
  .object({
    name: z.string().trim().min(1, 'Give the project a name').max(200),
    description: z.string().trim().max(10000).default(''),
    customerId: z.uuid(),
    serviceLocationId: z.uuid().nullable().default(null),
  })
  .meta({ id: 'CreateProject' });

export const UpdateProjectSchema = z
  .object({
    name: z.string().trim().min(1, 'Give the project a name').max(200),
    description: z.string().trim().max(10000),
    serviceLocationId: z.uuid().nullable(),
    status: z.enum(['active', 'completed']),
    /** The complete set of label names; unknown names create labels (VIS-012). */
    labels: z.array(LabelName).max(10, 'Up to 10 labels'),
  })
  .partial()
  .extend({ version: Version })
  .meta({ id: 'UpdateProject' });

export const VersionOnlySchema = z.object({ version: Version }).meta({ id: 'VersionOnly' });

export const ProjectSummarySchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    status: z.enum(['active', 'completed']),
    customer: Ref,
    serviceLocation: z.object({ id: z.uuid(), label: z.string() }).nullable(),
    /** The job this is the primary project of (C.1), if any. */
    job: z
      .object({ id: z.uuid(), number: z.string(), title: z.string(), status: z.enum(JOB_STATUSES) })
      .nullable(),
    mediaCount: z.int(),
    labels: z.array(z.string()),
    /** A recent photo's thumbnail (short-lived signed URL). */
    coverUrl: z.string().nullable(),
    lastMediaAt: Instant.nullable(),
    archivedAt: Instant.nullable(),
    createdAt: Instant,
  })
  .meta({ id: 'ProjectSummary' });

export const ProjectSchema = ProjectSummarySchema.extend({
  description: z.string(),
  timezone: z.string(),
  createdBy: Ref.nullable(),
  /** Visits of the linked job, for tagging media with the visit it was captured on. */
  visits: z.array(
    z.object({
      id: z.uuid(),
      label: z.string(),
      startAt: Instant.nullable(),
      status: z.string(),
    }),
  ),
  counts: z.object({ photo: z.int(), video: z.int(), document: z.int() }),
  version: z.int(),
  updatedAt: Instant,
}).meta({ id: 'Project' });

export const ProjectListQuerySchema = z.object({
  q: z.string().trim().max(100).optional().describe('Matches project name, job number or customer'),
  state: z.enum(['active', 'archived', 'all']).default('active'),
  customerId: z.uuid().optional(),
  jobId: z.uuid().optional(),
  label: z.string().trim().max(50).optional().describe('Projects with this label'),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(100).optional().describe('The `nextCursor` of the previous page'),
});

// ---- Media (C.5, C.10) ------------------------------------------------------------------------

const Location = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracyM: z.number().min(0).max(100000).nullable().default(null),
  source: z.enum(MEDIA_LOCATION_SOURCES),
});

export const CreateUploadSchema = z
  .object({
    /**
     * Client-generated id. Repeating a request with the same id returns the same asset, so an
     * offline queue can retry without creating duplicates (VIS-004).
     */
    id: z.uuid().optional(),
    fileName: z.string().trim().min(1).max(255),
    contentType: z.enum(contentTypes),
    sizeBytes: z.int().min(1),
    /** Hex SHA-256 of the file; the stored bytes are verified against it (VIS-005). */
    checksumSha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/, 'Send the SHA-256 checksum as 64 lowercase hex characters'),
    visitId: z.uuid().nullable().default(null),
    category: z.enum(MEDIA_CATEGORIES).nullable().default(null),
    caption: z.string().trim().max(2000).default(''),
    /** Device-reported capture time; never invented by the server (VIS-003). */
    capturedAt: Instant.nullable().default(null),
    capturedTzOffsetMinutes: z.int().min(-840).max(840).nullable().default(null),
    /** Only sent when the user allowed location access (VIS-003, C-17). */
    location: Location.nullable().default(null),
    device: z.string().trim().max(200).nullable().default(null),
  })
  .meta({ id: 'CreateUpload' });

export const UpdateMediaSchema = z
  .object({
    caption: z.string().trim().max(2000),
    category: z.enum(MEDIA_CATEGORIES).nullable(),
    visitId: z.uuid().nullable(),
  })
  .partial()
  .extend({ version: Version })
  .meta({ id: 'UpdateMedia' });

export const MoveMediaSchema = z
  .object({
    projectId: z.uuid(),
    reason: z.string().trim().min(1, 'Say why the media is moving').max(500),
    version: Version,
  })
  .meta({ id: 'MoveMedia' });

export const ArchiveMediaSchema = z
  .object({ reason: z.string().trim().min(1, 'Give a reason').max(500), version: Version })
  .meta({ id: 'ArchiveMedia' });

export const MediaSchema = z
  .object({
    id: z.uuid(),
    projectId: z.uuid(),
    job: z.object({ id: z.uuid(), number: z.string() }).nullable(),
    visitId: z.uuid().nullable(),
    kind: z.enum(MEDIA_KINDS),
    status: z.enum(MEDIA_STATUSES),
    failureReason: z.string().nullable(),
    category: z.enum(MEDIA_CATEGORIES).nullable(),
    caption: z.string(),
    originalFilename: z.string(),
    contentType: z.string(),
    sizeBytes: z.int(),
    checksumSha256: z.string(),
    width: z.int().nullable(),
    height: z.int().nullable(),
    capturedAt: Instant.nullable(),
    capturedTzOffsetMinutes: z.int().nullable(),
    location: z
      .object({
        latitude: z.number(),
        longitude: z.number(),
        accuracyM: z.number().nullable(),
        source: z.enum(MEDIA_LOCATION_SOURCES),
      })
      .nullable(),
    device: z.string().nullable(),
    uploadedBy: Ref,
    uploadedAt: Instant.nullable(),
    createdAt: Instant,
    archivedAt: Instant.nullable(),
    /** Short-lived signed URLs; null until the file exists. */
    urls: z.object({
      thumbnail: z.string().nullable(),
      preview: z.string().nullable(),
      original: z.string().nullable(),
    }),
    tags: z.array(z.object({ id: z.uuid(), name: z.string() })),
    commentCount: z.int(),
    /** True when the caller may edit captions, category and tags. */
    canEdit: z.boolean(),
    version: z.int(),
  })
  .meta({ id: 'Media' });

export const UploadSessionSchema = z
  .object({
    media: MediaSchema,
    /** Absent when the file was already uploaded (a retried session). */
    upload: z
      .object({
        url: z.string(),
        method: z.literal('PUT'),
        headers: z.record(z.string(), z.string()),
        expiresAt: Instant,
      })
      .nullable(),
  })
  .meta({ id: 'UploadSession' });

export const MediaListQuerySchema = z.object({
  kind: z.enum(MEDIA_KINDS).optional(),
  category: z.enum(MEDIA_CATEGORIES).optional(),
  visitId: z.uuid().optional(),
  tagId: z.uuid().optional(),
  q: z.string().trim().max(100).optional().describe('Words in captions, file names or tags'),
  archived: z.stringbool().default(false),
  limit: z.coerce.number().int().min(1).max(100).default(48),
  cursor: z.string().max(100).optional().describe('The `nextCursor` of the previous page'),
});

// ---- Tags and comments (VIS-012, VIS-018) -----------------------------------------------------

export const TagMediaSchema = z
  .object({
    /** Tag names to apply; unknown names create tags. */
    add: z.array(LabelName).max(20).default([]),
    remove: z.array(z.uuid()).max(20).default([]),
  })
  .meta({ id: 'TagMedia' });

export const TagSchema = z
  .object({ id: z.uuid(), name: z.string(), count: z.int() })
  .meta({ id: 'MediaTag' });

export const CreateCommentSchema = z
  .object({
    body: z.string().trim().min(1, 'Write a comment').max(5000),
    mediaId: z.uuid().nullable().default(null),
    /** A point on the photo, as fractions of its width and height. */
    anchor: z
      .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })
      .nullable()
      .default(null),
  })
  .meta({ id: 'CreateComment' });

export const CommentSchema = z
  .object({
    id: z.uuid(),
    projectId: z.uuid(),
    mediaId: z.uuid().nullable(),
    body: z.string(),
    anchor: z.object({ x: z.number(), y: z.number() }).nullable(),
    author: Ref,
    createdAt: Instant,
    withdrawnAt: Instant.nullable(),
    canWithdraw: z.boolean(),
  })
  .meta({ id: 'Comment' });

export const CommentListQuerySchema = z.object({
  mediaId: z.uuid().optional().describe('Only comments on this photo or file'),
});

export type TagMediaInput = z.output<typeof TagMediaSchema>;
export type MediaTagSummary = z.infer<typeof TagSchema>;
export type CreateCommentInput = z.output<typeof CreateCommentSchema>;
export type Comment = z.infer<typeof CommentSchema>;
export type CommentListQuery = z.output<typeof CommentListQuerySchema>;

export type CreateProjectInput = z.output<typeof CreateProjectSchema>;
export type UpdateProjectInput = z.output<typeof UpdateProjectSchema>;
export type ProjectListQuery = z.output<typeof ProjectListQuerySchema>;
export type ProjectSummary = z.infer<typeof ProjectSummarySchema>;
export type Project = z.infer<typeof ProjectSchema>;
export type CreateUploadInput = z.output<typeof CreateUploadSchema>;
export type UpdateMediaInput = z.output<typeof UpdateMediaSchema>;
export type MoveMediaInput = z.output<typeof MoveMediaSchema>;
export type ArchiveMediaInput = z.output<typeof ArchiveMediaSchema>;
export type MediaListQuery = z.output<typeof MediaListQuerySchema>;
export type Media = z.infer<typeof MediaSchema>;
export type UploadSession = z.infer<typeof UploadSessionSchema>;

const read = {
  kind: 'organization',
  anyPermission: ['project.read', 'project.read_assigned'],
} as const;
const manage = { kind: 'organization', permission: 'project.manage' } as const;
const upload = { kind: 'organization', permission: 'media.upload' } as const;
const projectParams = z.object({ projectId: z.uuid() });
const mediaParams = z.object({ mediaId: z.uuid() });
const commentParams = z.object({ commentId: z.uuid() });

export const projectRoutes = {
  list: defineRoute({
    operationId: 'listProjects',
    method: 'get',
    path: '/projects',
    summary:
      'Work projects, newest first; with only `project.read_assigned`, projects of assigned jobs',
    tags: ['Projects'],
    access: read,
    request: { query: ProjectListQuerySchema },
    responses: {
      200: z.object({ data: z.array(ProjectSummarySchema), nextCursor: z.string().nullable() }),
    },
  }),
  create: defineRoute({
    operationId: 'createProject',
    method: 'post',
    path: '/projects',
    summary: 'A standalone project (inspection, warranty, site record); job projects are automatic',
    tags: ['Projects'],
    access: manage,
    request: { body: CreateProjectSchema },
    responses: { 201: ProjectSchema },
  }),
  get: defineRoute({
    operationId: 'getProject',
    method: 'get',
    path: '/projects/{projectId}',
    summary: 'A project with its media counts and the visits of its job',
    tags: ['Projects'],
    access: read,
    request: { params: projectParams },
    responses: { 200: ProjectSchema },
    errors: [404],
  }),
  update: defineRoute({
    operationId: 'updateProject',
    method: 'patch',
    path: '/projects/{projectId}',
    summary: 'Rename, describe or complete a project',
    tags: ['Projects'],
    access: manage,
    request: { params: projectParams, body: UpdateProjectSchema },
    responses: { 200: ProjectSchema },
    errors: [404, 409],
  }),
  archive: defineRoute({
    operationId: 'archiveProject',
    method: 'post',
    path: '/projects/{projectId}/archive',
    summary: 'Archive a project; its media is kept',
    tags: ['Projects'],
    access: manage,
    request: { params: projectParams, body: VersionOnlySchema },
    responses: { 200: ProjectSchema },
    errors: [404, 409],
  }),
  restore: defineRoute({
    operationId: 'restoreProject',
    method: 'post',
    path: '/projects/{projectId}/restore',
    summary: 'Bring an archived project back',
    tags: ['Projects'],
    access: manage,
    request: { params: projectParams, body: VersionOnlySchema },
    responses: { 200: ProjectSchema },
    errors: [404, 409],
  }),
  activity: defineRoute({
    operationId: 'projectActivity',
    method: 'get',
    path: '/projects/{projectId}/activity',
    summary: 'Project feed: media and job events, newest first (VIS-011)',
    tags: ['Projects'],
    access: read,
    request: { params: projectParams },
    responses: { 200: z.object({ data: z.array(TimelineEntrySchema) }) },
    errors: [404],
  }),
  createUpload: defineRoute({
    operationId: 'createMediaUpload',
    method: 'post',
    path: '/projects/{projectId}/media/upload-sessions',
    summary:
      'Start an upload: creates the asset and returns a short-lived URL for the bytes (VIS-001)',
    tags: ['Media'],
    access: upload,
    request: { params: projectParams, body: CreateUploadSchema },
    responses: { 201: UploadSessionSchema },
    errors: [404, 409],
  }),
  complete: defineRoute({
    operationId: 'completeMediaUpload',
    method: 'post',
    path: '/media/{mediaId}/complete',
    summary: 'Confirm an upload: checks size and file type, then queues verification',
    tags: ['Media'],
    access: upload,
    request: { params: mediaParams },
    responses: { 200: MediaSchema },
    errors: [404, 409],
  }),
  listMedia: defineRoute({
    operationId: 'listProjectMedia',
    method: 'get',
    path: '/projects/{projectId}/media',
    summary: 'Photos, videos and files of a project, newest first',
    tags: ['Media'],
    access: read,
    request: { params: projectParams, query: MediaListQuerySchema },
    responses: {
      200: z.object({ data: z.array(MediaSchema), nextCursor: z.string().nullable() }),
    },
    errors: [404],
  }),
  getMedia: defineRoute({
    operationId: 'getMedia',
    method: 'get',
    path: '/media/{mediaId}',
    summary: 'One media asset with signed URLs',
    tags: ['Media'],
    access: read,
    request: { params: mediaParams },
    responses: { 200: MediaSchema },
    errors: [404],
  }),
  updateMedia: defineRoute({
    operationId: 'updateMedia',
    method: 'patch',
    path: '/media/{mediaId}',
    summary: 'Caption, category or visit; own uploads, or anyone’s with `media.manage`',
    tags: ['Media'],
    access: upload,
    request: { params: mediaParams, body: UpdateMediaSchema },
    responses: { 200: MediaSchema },
    errors: [404, 409],
  }),
  moveMedia: defineRoute({
    operationId: 'moveMedia',
    method: 'post',
    path: '/media/{mediaId}/move',
    summary: 'Correct the project an asset belongs to; audited (VIS-001)',
    tags: ['Media'],
    access: manage,
    request: { params: mediaParams, body: MoveMediaSchema },
    responses: { 200: MediaSchema },
    errors: [404, 409],
  }),
  archiveMedia: defineRoute({
    operationId: 'archiveMedia',
    method: 'post',
    path: '/media/{mediaId}/archive',
    summary: 'Hide an asset from the project; the original is retained (VIS-034)',
    tags: ['Media'],
    access: { kind: 'organization', permission: 'media.delete' },
    request: { params: mediaParams, body: ArchiveMediaSchema },
    responses: { 200: MediaSchema },
    errors: [404, 409],
  }),
  tags: defineRoute({
    operationId: 'listMediaTags',
    method: 'get',
    path: '/media-tags',
    summary: 'The organization’s media tags with how often each is used',
    tags: ['Media'],
    access: read,
    responses: { 200: z.object({ data: z.array(TagSchema) }) },
  }),
  labels: defineRoute({
    operationId: 'listProjectLabels',
    method: 'get',
    path: '/project-labels',
    summary: 'The organization’s project labels',
    tags: ['Projects'],
    access: read,
    responses: { 200: z.object({ data: z.array(TagSchema) }) },
  }),
  tagMedia: defineRoute({
    operationId: 'tagMedia',
    method: 'post',
    path: '/media/{mediaId}/tags',
    summary: 'Add and remove tags on an asset (VIS-012)',
    tags: ['Media'],
    access: upload,
    request: { params: mediaParams, body: TagMediaSchema },
    responses: { 200: MediaSchema },
    errors: [404, 409],
  }),
  comments: defineRoute({
    operationId: 'listComments',
    method: 'get',
    path: '/projects/{projectId}/comments',
    summary: 'Project and media comments, oldest first (VIS-018)',
    tags: ['Projects'],
    access: read,
    request: { params: projectParams, query: CommentListQuerySchema },
    responses: { 200: z.object({ data: z.array(CommentSchema) }) },
    errors: [404],
  }),
  comment: defineRoute({
    operationId: 'createComment',
    method: 'post',
    path: '/projects/{projectId}/comments',
    summary: 'Comment on a project, or on a photo at an optional point',
    tags: ['Projects'],
    access: upload,
    request: { params: projectParams, body: CreateCommentSchema },
    responses: { 201: CommentSchema },
    errors: [404, 409],
  }),
  withdrawComment: defineRoute({
    operationId: 'withdrawComment',
    method: 'post',
    path: '/comments/{commentId}/withdraw',
    summary: 'Withdraw a comment; the thread keeps its place (author or `media.manage`)',
    tags: ['Projects'],
    access: upload,
    request: { params: commentParams },
    responses: { 200: CommentSchema },
    errors: [404, 409],
  }),
};
