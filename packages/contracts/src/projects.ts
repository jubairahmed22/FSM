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
    serviceLocation: z
      .object({
        id: z.uuid(),
        label: z.string(),
        /** SCH-006 / VIS-014: where the location is on a map, when recorded. */
        coordinates: z.object({ latitude: z.number(), longitude: z.number() }).nullable(),
      })
      .nullable(),
    /** The job this is the primary project of (C.1), if any. */
    job: z
      .object({ id: z.uuid(), number: z.string(), title: z.string(), status: z.enum(JOB_STATUSES) })
      .nullable(),
    mediaCount: z.int(),
    labels: z.array(z.string()),
    /** Live groups the project belongs to (VIS-014). */
    groups: z.array(Ref),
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
  groupId: z.uuid().optional().describe('Projects in this group'),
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

/** A one-off link that saves the original file; each request is audited (VIS-034). */
export const MediaDownloadSchema = z
  .object({
    url: z.string(),
    fileName: z.string(),
    expiresAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'MediaDownload' });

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
    /** The current markup revision, or null when the photo has no markup (VIS-009). */
    annotationRevision: z.int().nullable(),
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
  albumId: z.uuid().optional(),
  q: z.string().trim().max(100).optional().describe('Words in captions, file names or tags'),
  archived: z
    .stringbool()
    .default(false)
    .describe('Archived items instead of current ones; needs media.delete (VIS-034)'),
  limit: z.coerce.number().int().min(1).max(100).default(48),
  cursor: z.string().max(100).optional().describe('The `nextCursor` of the previous page'),
});

const Day = z.iso.date();

/** The company feed (C.5.5): recent media across the projects the caller can see. */
export const MediaFeedQuerySchema = z.object({
  projectId: z.uuid().optional(),
  customerId: z.uuid().optional(),
  uploadedBy: z.uuid().optional(),
  branchId: z.uuid().optional().describe('Media of projects whose job is in this branch'),
  projectStatus: z.enum(['active', 'completed']).optional(),
  kind: z.enum(MEDIA_KINDS).optional(),
  category: z.enum(MEDIA_CATEGORIES).optional(),
  tagId: z.uuid().optional(),
  q: z.string().trim().max(100).optional(),
  from: Day.optional().describe('First upload day, in the organization’s time zone'),
  to: Day.optional().describe('Last upload day, in the organization’s time zone'),
  limit: z.coerce.number().int().min(1).max(100).default(48),
  cursor: z.string().max(100).optional(),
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
    /** The markup revision a pinned comment was made against. */
    annotationRevision: z.int().nullable(),
    author: Ref,
    /** Written by an external project collaborator (VIS-020), not a team member. */
    fromCollaborator: z.boolean(),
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

// ---- Markup (VIS-009, C.5.3) -------------------------------------------------------------------

const Fraction = z.number().min(0).max(1);
const Point = z.object({ x: Fraction, y: Fraction });
export const ANNOTATION_COLORS = ['red', 'yellow', 'blue', 'green', 'white', 'black'] as const;
const Color = z.enum(ANNOTATION_COLORS);
const Stroke = z.enum(['thin', 'medium', 'thick']);

/** One vector shape; coordinates are fractions of the image's width and height. */
export const AnnotationObjectSchema = z
  .discriminatedUnion('type', [
    z.object({
      type: z.enum(['arrow', 'line']),
      from: Point,
      to: Point,
      color: Color,
      stroke: Stroke,
    }),
    z.object({
      type: z.enum(['rectangle', 'ellipse']),
      x: Fraction,
      y: Fraction,
      width: Fraction,
      height: Fraction,
      color: Color,
      stroke: Stroke,
    }),
    z.object({
      type: z.enum(['pen', 'highlighter']),
      points: z.array(Point).min(2).max(500),
      color: Color,
      stroke: Stroke,
    }),
    z.object({
      type: z.literal('text'),
      at: Point,
      text: z.string().trim().min(1).max(200),
      color: Color,
    }),
    z.object({
      type: z.literal('marker'),
      at: Point,
      number: z.int().min(1).max(99),
      color: Color,
    }),
    /**
     * An area customers never see (C.5.3): customer-facing exports use a derivative with it
     * destroyed, whether or not the rest of the markup is shared. The original is untouched.
     */
    z.object({
      type: z.literal('blur'),
      x: Fraction,
      y: Fraction,
      width: Fraction,
      height: Fraction,
    }),
  ])
  .meta({ id: 'AnnotationObject' });

export const SaveAnnotationSchema = z
  .object({
    /** The revision this edit started from; null when the photo had no markup. */
    baseRevision: z.int().min(1).nullable(),
    objects: z.array(AnnotationObjectSchema).max(200, 'Up to 200 shapes'),
    shareable: z.boolean().default(false),
  })
  .meta({ id: 'SaveAnnotation' });

const RevisionSummary = z.object({ revision: z.int(), author: Ref, createdAt: Instant });

export const REDACTION_STATUSES = ['pending', 'ready', 'failed'] as const;

export const AnnotationRevisionSchema = RevisionSummary.extend({
  mediaId: z.uuid(),
  objects: z.array(AnnotationObjectSchema),
  shareable: z.boolean(),
  /**
   * The blurred copy customers see when this revision has blur areas (VIS-009): made by a
   * background job, so `pending` for a moment after saving. Null without blur areas.
   */
  redaction: z.object({ status: z.enum(REDACTION_STATUSES), regions: z.int().min(1) }).nullable(),
}).meta({ id: 'AnnotationRevision' });

export const AnnotationHistorySchema = z
  .object({
    /** Newest first. */
    revisions: z.array(RevisionSummary),
    /** The requested revision, or the current one. */
    selected: AnnotationRevisionSchema.nullable(),
  })
  .meta({ id: 'AnnotationHistory' });

export const AnnotationQuerySchema = z.object({
  revision: z.coerce.number().int().min(1).optional(),
});

// ---- Before and after (VIS-007, C.5.4) ---------------------------------------------------------

export const CreateComparisonSchema = z
  .object({
    projectId: z.uuid(),
    title: z.string().trim().min(1, 'Name the pair').max(120),
    caption: z.string().trim().max(1000).default(''),
    beforeId: z.uuid(),
    afterId: z.uuid(),
  })
  .meta({ id: 'CreateComparison' });

export const UpdateComparisonSchema = z
  .object({
    title: z.string().trim().min(1, 'Name the pair').max(120),
    caption: z.string().trim().max(1000),
    beforeId: z.uuid(),
    afterId: z.uuid(),
    /** Approval for customer-facing reports and links; needs `media.manage`. */
    customerVisible: z.boolean(),
  })
  .partial()
  .extend({ version: Version })
  .meta({ id: 'UpdateComparison' });

export const ComparisonSchema = z
  .object({
    id: z.uuid(),
    projectId: z.uuid(),
    title: z.string(),
    caption: z.string(),
    before: MediaSchema,
    after: MediaSchema,
    position: z.int(),
    customerVisible: z.boolean(),
    createdBy: Ref,
    createdAt: Instant,
    archivedAt: Instant.nullable(),
    canEdit: z.boolean(),
    version: z.int(),
  })
  .meta({ id: 'Comparison' });

export type AnnotationObject = z.infer<typeof AnnotationObjectSchema>;
export type AnnotationColor = (typeof ANNOTATION_COLORS)[number];
export type SaveAnnotationInput = z.output<typeof SaveAnnotationSchema>;
export type AnnotationRevision = z.infer<typeof AnnotationRevisionSchema>;
export type AnnotationHistory = z.infer<typeof AnnotationHistorySchema>;
export type AnnotationQuery = z.output<typeof AnnotationQuerySchema>;
export type CreateComparisonInput = z.output<typeof CreateComparisonSchema>;
export type UpdateComparisonInput = z.output<typeof UpdateComparisonSchema>;
export type Comparison = z.infer<typeof ComparisonSchema>;

// ---- Albums and bulk actions (VIS-013) ---------------------------------------------------------

export const CreateAlbumSchema = z
  .object({
    name: z.string().trim().min(1, 'Name the album').max(80),
    description: z.string().trim().max(1000).default(''),
  })
  .meta({ id: 'CreateAlbum' });

export const UpdateAlbumSchema = z
  .object({
    name: z.string().trim().min(1, 'Name the album').max(80),
    description: z.string().trim().max(1000),
  })
  .partial()
  .extend({ version: Version })
  .meta({ id: 'UpdateAlbum' });

export const AlbumSchema = z
  .object({
    id: z.uuid(),
    projectId: z.uuid(),
    name: z.string(),
    description: z.string(),
    itemCount: z.int(),
    coverUrl: z.url().nullable(),
    createdBy: Ref,
    archivedAt: Instant.nullable(),
    canEdit: z.boolean(),
    updatedAt: Instant,
    version: z.int(),
  })
  .meta({ id: 'Album' });

export const BULK_ACTIONS = [
  'tag',
  'untag',
  'set_category',
  'add_to_album',
  'remove_from_album',
  'move',
  'archive',
] as const;

/** One action over up to 100 assets; each asset is authorized on its own (VIS-013). */
export const BulkActionSchema = z
  .discriminatedUnion('action', [
    z.object({ action: z.literal('tag'), tags: z.array(LabelName).min(1).max(20) }),
    z.object({ action: z.literal('untag'), tagId: z.uuid() }),
    z.object({ action: z.literal('set_category'), category: z.enum(MEDIA_CATEGORIES).nullable() }),
    z.object({ action: z.enum(['add_to_album', 'remove_from_album']), albumId: z.uuid() }),
    z.object({
      action: z.literal('move'),
      projectId: z.uuid(),
      reason: z.string().trim().min(1, 'Give a reason').max(500),
    }),
    z.object({
      action: z.literal('archive'),
      reason: z.string().trim().min(1, 'Give a reason').max(500),
    }),
  ])
  .and(z.object({ mediaIds: z.array(z.uuid()).min(1).max(100) }))
  .meta({ id: 'BulkAction' });

export const BulkResultSchema = z
  .object({
    action: z.enum(BULK_ACTIONS),
    succeeded: z.array(z.uuid()),
    /** Items left unchanged, each with the reason. */
    failed: z.array(z.object({ id: z.uuid(), code: z.string(), message: z.string() })),
  })
  .meta({ id: 'BulkResult' });

/** Originals of a selection to save (VIS-013); each item is authorized and audited on its own. */
export const BulkDownloadSchema = z
  .object({ mediaIds: z.array(z.uuid()).min(1).max(100) })
  .meta({ id: 'BulkDownload' });

export const BulkDownloadResultSchema = z
  .object({
    /** One short-lived link per original, in the order asked. */
    files: z.array(z.object({ id: z.uuid(), fileName: z.string(), url: z.string() })),
    failed: z.array(z.object({ id: z.uuid(), code: z.string(), message: z.string() })),
    expiresAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'BulkDownloadResult' });

export const FeedItemSchema = MediaSchema.extend({
  project: z.object({ id: z.uuid(), name: z.string(), customer: Ref }),
}).meta({ id: 'FeedItem' });

export type MediaFeedQuery = z.output<typeof MediaFeedQuerySchema>;
export type FeedItem = z.infer<typeof FeedItemSchema>;
export type CreateAlbumInput = z.output<typeof CreateAlbumSchema>;
export type UpdateAlbumInput = z.output<typeof UpdateAlbumSchema>;
export type Album = z.infer<typeof AlbumSchema>;
export type BulkActionInput = z.output<typeof BulkActionSchema>;
export type BulkAction = (typeof BULK_ACTIONS)[number];
export type BulkResult = z.infer<typeof BulkResultSchema>;
export type BulkDownloadInput = z.output<typeof BulkDownloadSchema>;
export type BulkDownloadResult = z.infer<typeof BulkDownloadResultSchema>;

// ---- Project groups and views (VIS-014) -------------------------------------------------------

const GroupName = z.string().trim().min(1, 'Give the group a name').max(100);

export const ProjectGroupSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    description: z.string(),
    /** Projects in the group the caller can see; archived projects are counted separately. */
    projectCount: z.int(),
    archivedProjectCount: z.int(),
    archivedAt: Instant.nullable(),
    version: z.int(),
    createdAt: Instant,
  })
  .meta({ id: 'ProjectGroup' });

export const CreateProjectGroupSchema = z
  .object({ name: GroupName, description: z.string().trim().max(2000).default('') })
  .meta({ id: 'CreateProjectGroup' });

export const UpdateProjectGroupSchema = z
  .object({ name: GroupName, description: z.string().trim().max(2000) })
  .partial()
  .extend({ version: Version })
  .meta({ id: 'UpdateProjectGroup' });

export const ProjectGroupListQuerySchema = z.object({
  state: z.enum(['active', 'archived', 'all']).default('active'),
});

export const SetProjectGroupsSchema = z
  .object({
    /** The complete set of groups; archived groups cannot be added. */
    groupIds: z.array(z.uuid()).max(20, 'Up to 20 groups'),
    version: Version,
  })
  .meta({ id: 'SetProjectGroups' });

export const PROJECT_VIEWS = ['status', 'team', 'location', 'group'] as const;

export const ProjectViewQuerySchema = z.object({
  by: z.enum(PROJECT_VIEWS),
  state: z.enum(['active', 'archived', 'all']).default('active'),
  groupId: z.uuid().optional(),
  label: z.string().trim().max(50).optional(),
  q: z.string().trim().max(100).optional(),
});

/**
 * Projects arranged in columns by one attribute. A project shows in every column it belongs to
 * (several technicians, several groups); it is the same project, never a copy.
 */
export const ProjectViewSchema = z
  .object({
    by: z.enum(PROJECT_VIEWS),
    columns: z.array(
      z.object({
        key: z.string(),
        label: z.string(),
        count: z.int(),
        /** The newest projects of the column, at most 25. */
        projects: z.array(ProjectSummarySchema),
      }),
    ),
    /** True when more than 500 projects matched and only the newest 500 were arranged. */
    truncated: z.boolean(),
  })
  .meta({ id: 'ProjectView' });

export type ProjectGroup = z.infer<typeof ProjectGroupSchema>;
export type CreateProjectGroupInput = z.output<typeof CreateProjectGroupSchema>;
export type UpdateProjectGroupInput = z.output<typeof UpdateProjectGroupSchema>;
export type ProjectGroupListQuery = z.output<typeof ProjectGroupListQuerySchema>;
export type SetProjectGroupsInput = z.output<typeof SetProjectGroupsSchema>;
export type ProjectViewQuery = z.output<typeof ProjectViewQuerySchema>;
export type ProjectView = z.infer<typeof ProjectViewSchema>;

// ---- Project boards (VIS-014) -----------------------------------------------------------------

const BoardName = z.string().trim().min(1, 'Give the board a name').max(100);
const ColumnName = z.string().trim().min(1, 'Name every column').max(60);

export const ProjectBoardSummarySchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    columns: z.array(z.object({ id: z.uuid(), name: z.string(), count: z.int() })),
    archivedAt: Instant.nullable(),
    version: z.int(),
    createdAt: Instant,
  })
  .meta({ id: 'ProjectBoardSummary' });

/** A board with its cards in order. Cards for projects the caller cannot see are left out. */
export const ProjectBoardSchema = ProjectBoardSummarySchema.extend({
  cards: z.array(
    z.object({ columnId: z.uuid(), position: z.int(), project: ProjectSummarySchema }),
  ),
}).meta({ id: 'ProjectBoard' });

export const CreateProjectBoardSchema = z
  .object({
    name: BoardName,
    columns: z
      .array(ColumnName)
      .min(1, 'Add at least one column')
      .max(12, 'Up to 12 columns')
      .default(['To do', 'In progress', 'Done']),
  })
  .meta({ id: 'CreateProjectBoard' });

export const UpdateProjectBoardSchema = z
  .object({
    name: BoardName.optional(),
    /** The complete, ordered column list; keep `id` to keep a column and its cards. */
    columns: z
      .array(z.object({ id: z.uuid().optional(), name: ColumnName }))
      .min(1, 'Add at least one column')
      .max(12, 'Up to 12 columns')
      .optional(),
    version: Version,
  })
  .meta({ id: 'UpdateProjectBoard' });

export const PlaceBoardCardSchema = z
  .object({
    projectId: z.uuid(),
    columnId: z.uuid(),
    /** 0-based place in the column; past the end means last. */
    position: z.int().min(0).optional(),
  })
  .meta({ id: 'PlaceBoardCard' });

export type ProjectBoardSummary = z.infer<typeof ProjectBoardSummarySchema>;
export type ProjectBoard = z.infer<typeof ProjectBoardSchema>;
export type CreateProjectBoardInput = z.output<typeof CreateProjectBoardSchema>;
export type UpdateProjectBoardInput = z.output<typeof UpdateProjectBoardSchema>;
export type PlaceBoardCardInput = z.output<typeof PlaceBoardCardSchema>;

/** VIS-026: the live QR code of a project; `url` is what the code encodes. */
export const ProjectQrCodeSchema = z.object({
  token: z.string(),
  url: z.url(),
  createdAt: z.iso.datetime(),
  createdBy: z.object({ id: z.uuid(), name: z.string() }).nullable(),
});
export const ProjectQrStateSchema = z.object({ qrCode: ProjectQrCodeSchema.nullable() });
/** Where a scanned code leads; archived and completed projects are shown, not opened blindly. */
export const QrResolutionSchema = z.object({
  projectId: z.uuid(),
  projectName: z.string(),
  status: z.enum(['active', 'completed']),
  archived: z.boolean(),
});
export type ProjectQrCode = z.infer<typeof ProjectQrCodeSchema>;
export type ProjectQrState = z.infer<typeof ProjectQrStateSchema>;
export type QrResolution = z.infer<typeof QrResolutionSchema>;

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
export type MediaDownload = z.infer<typeof MediaDownloadSchema>;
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
const comparisonParams = z.object({ comparisonId: z.uuid() });
const albumParams = z.object({ albumId: z.uuid() });
const groupParams = z.object({ groupId: z.uuid() });
const boardParams = z.object({ boardId: z.uuid() });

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
  groups: defineRoute({
    operationId: 'listProjectGroups',
    method: 'get',
    path: '/project-groups',
    summary: 'Project groups by name, with how many visible projects each holds (VIS-014)',
    tags: ['Projects'],
    access: read,
    request: { query: ProjectGroupListQuerySchema },
    responses: { 200: z.object({ data: z.array(ProjectGroupSchema) }) },
  }),
  createGroup: defineRoute({
    operationId: 'createProjectGroup',
    method: 'post',
    path: '/project-groups',
    summary: 'A named group of projects; 409 if a live group already has the name',
    tags: ['Projects'],
    access: manage,
    request: { body: CreateProjectGroupSchema },
    responses: { 201: ProjectGroupSchema },
    errors: [409],
  }),
  getGroup: defineRoute({
    operationId: 'getProjectGroup',
    method: 'get',
    path: '/project-groups/{groupId}',
    summary: 'One project group',
    tags: ['Projects'],
    access: read,
    request: { params: groupParams },
    responses: { 200: ProjectGroupSchema },
    errors: [404],
  }),
  updateGroup: defineRoute({
    operationId: 'updateProjectGroup',
    method: 'patch',
    path: '/project-groups/{groupId}',
    summary: 'Rename or describe a group',
    tags: ['Projects'],
    access: manage,
    request: { params: groupParams, body: UpdateProjectGroupSchema },
    responses: { 200: ProjectGroupSchema },
    errors: [404, 409],
  }),
  archiveGroup: defineRoute({
    operationId: 'archiveProjectGroup',
    method: 'post',
    path: '/project-groups/{groupId}/archive',
    summary: 'Archive a group; its projects are untouched and keep their other groups',
    tags: ['Projects'],
    access: manage,
    request: { params: groupParams, body: VersionOnlySchema },
    responses: { 200: ProjectGroupSchema },
    errors: [404, 409],
  }),
  restoreGroup: defineRoute({
    operationId: 'restoreProjectGroup',
    method: 'post',
    path: '/project-groups/{groupId}/restore',
    summary: 'Restore an archived group; 409 if a live group took its name meanwhile',
    tags: ['Projects'],
    access: manage,
    request: { params: groupParams, body: VersionOnlySchema },
    responses: { 200: ProjectGroupSchema },
    errors: [404, 409],
  }),
  setGroups: defineRoute({
    operationId: 'setProjectGroups',
    method: 'post',
    path: '/projects/{projectId}/groups',
    summary: 'Put a project in exactly these groups',
    tags: ['Projects'],
    access: manage,
    request: { params: projectParams, body: SetProjectGroupsSchema },
    responses: { 200: ProjectSchema },
    errors: [404, 409],
  }),
  view: defineRoute({
    operationId: 'projectView',
    method: 'get',
    path: '/project-views',
    summary: 'Visible projects arranged in columns by status, team, location or group',
    tags: ['Projects'],
    access: read,
    request: { query: ProjectViewQuerySchema },
    responses: { 200: ProjectViewSchema },
  }),
  boards: defineRoute({
    operationId: 'listProjectBoards',
    method: 'get',
    path: '/project-boards',
    summary: 'Project boards with their columns and visible card counts (VIS-014)',
    tags: ['Projects'],
    access: read,
    request: { query: ProjectGroupListQuerySchema },
    responses: { 200: z.object({ data: z.array(ProjectBoardSummarySchema) }) },
  }),
  createBoard: defineRoute({
    operationId: 'createProjectBoard',
    method: 'post',
    path: '/project-boards',
    summary: 'A board with named columns; 409 if a live board already has the name',
    tags: ['Projects'],
    access: manage,
    request: { body: CreateProjectBoardSchema },
    responses: { 201: ProjectBoardSchema },
    errors: [409],
  }),
  getBoard: defineRoute({
    operationId: 'getProjectBoard',
    method: 'get',
    path: '/project-boards/{boardId}',
    summary: 'A board with its cards in column order',
    tags: ['Projects'],
    access: read,
    request: { params: boardParams },
    responses: { 200: ProjectBoardSchema },
    errors: [404],
  }),
  updateBoard: defineRoute({
    operationId: 'updateProjectBoard',
    method: 'patch',
    path: '/project-boards/{boardId}',
    summary: 'Rename a board or change its columns; a column that still has cards cannot go',
    tags: ['Projects'],
    access: manage,
    request: { params: boardParams, body: UpdateProjectBoardSchema },
    responses: { 200: ProjectBoardSchema },
    errors: [404, 409],
  }),
  archiveBoard: defineRoute({
    operationId: 'archiveProjectBoard',
    method: 'post',
    path: '/project-boards/{boardId}/archive',
    summary: 'Archive a board; its cards are kept for a restore',
    tags: ['Projects'],
    access: manage,
    request: { params: boardParams, body: VersionOnlySchema },
    responses: { 200: ProjectBoardSchema },
    errors: [404, 409],
  }),
  restoreBoard: defineRoute({
    operationId: 'restoreProjectBoard',
    method: 'post',
    path: '/project-boards/{boardId}/restore',
    summary: 'Restore an archived board; 409 if a live board took its name meanwhile',
    tags: ['Projects'],
    access: manage,
    request: { params: boardParams, body: VersionOnlySchema },
    responses: { 200: ProjectBoardSchema },
    errors: [404, 409],
  }),
  placeCard: defineRoute({
    operationId: 'placeBoardCard',
    method: 'post',
    path: '/project-boards/{boardId}/cards',
    summary: 'Put a project on the board, or move it to a column and place',
    tags: ['Projects'],
    access: manage,
    request: { params: boardParams, body: PlaceBoardCardSchema },
    responses: { 200: ProjectBoardSchema },
    errors: [404, 409],
  }),
  removeCard: defineRoute({
    operationId: 'removeBoardCard',
    method: 'delete',
    path: '/project-boards/{boardId}/cards/{projectId}',
    summary: 'Take a project off the board; the project itself is unchanged',
    tags: ['Projects'],
    access: manage,
    request: { params: z.object({ boardId: z.uuid(), projectId: z.uuid() }) },
    responses: { 200: ProjectBoardSchema },
    errors: [404, 409],
  }),
  qrCode: defineRoute({
    operationId: 'getProjectQrCode',
    method: 'get',
    path: '/projects/{projectId}/qr-code',
    summary: 'The project’s live QR code, if it has one (VIS-026)',
    tags: ['Projects'],
    access: read,
    request: { params: projectParams },
    responses: { 200: ProjectQrStateSchema },
    errors: [404],
  }),
  createQrCode: defineRoute({
    operationId: 'createProjectQrCode',
    method: 'post',
    path: '/projects/{projectId}/qr-code',
    summary: 'Make a QR code for the project; an existing code is turned off and replaced',
    tags: ['Projects'],
    access: manage,
    request: { params: projectParams },
    responses: { 200: ProjectQrStateSchema },
    errors: [404, 409],
  }),
  revokeQrCode: defineRoute({
    operationId: 'revokeProjectQrCode',
    method: 'delete',
    path: '/projects/{projectId}/qr-code',
    summary: 'Turn the project’s QR code off; printed copies stop opening the project',
    tags: ['Projects'],
    access: manage,
    request: { params: projectParams },
    responses: { 200: ProjectQrStateSchema },
    errors: [404],
  }),
  qrLabel: defineRoute({
    operationId: 'projectQrLabel',
    method: 'get',
    path: '/projects/{projectId}/qr-code/label',
    summary: 'A printable PDF label with the project’s QR code; 409 if it has none',
    tags: ['Projects'],
    access: read,
    request: { params: projectParams },
    produces: 'application/pdf',
    responses: { 200: z.string().meta({ format: 'binary' }) },
    errors: [404, 409],
  }),
  resolveQrCode: defineRoute({
    operationId: 'resolveQrCode',
    method: 'get',
    path: '/qr-codes/{token}',
    summary:
      'The project a scanned code points to, for a member who can see it; 404 if it was turned off',
    tags: ['Projects'],
    access: read,
    request: { params: z.object({ token: z.string().min(1).max(64) }) },
    responses: { 200: QrResolutionSchema },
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
  restoreMedia: defineRoute({
    operationId: 'restoreMedia',
    method: 'post',
    path: '/media/{mediaId}/restore',
    summary: 'Bring an archived asset back into its project (VIS-034)',
    tags: ['Media'],
    access: { kind: 'organization', permission: 'media.delete' },
    request: { params: mediaParams, body: VersionOnlySchema },
    responses: { 200: MediaSchema },
    errors: [404, 409],
  }),
  downloadMedia: defineRoute({
    operationId: 'downloadMedia',
    method: 'post',
    path: '/media/{mediaId}/download',
    summary: 'A short-lived link that saves the original file; the download is audited (VIS-034)',
    tags: ['Media'],
    access: read,
    request: { params: mediaParams },
    responses: { 200: MediaDownloadSchema },
    errors: [404, 409],
  }),
  downloadWatermarked: defineRoute({
    operationId: 'downloadWatermarkedMedia',
    method: 'post',
    path: '/media/{mediaId}/watermarked',
    summary:
      'A JPEG copy of a photo with the company logo drawn on it; the original is untouched (VIS-010)',
    tags: ['Media'],
    access: read,
    request: { params: mediaParams },
    produces: 'image/jpeg',
    responses: { 200: z.string().meta({ format: 'binary' }) },
    errors: [404, 409],
  }),
  mediaHistory: defineRoute({
    operationId: 'mediaHistory',
    method: 'get',
    path: '/media/{mediaId}/history',
    summary: 'Who did what to an asset, newest first (VIS-034 audit history)',
    tags: ['Media'],
    access: read,
    request: { params: mediaParams },
    responses: { 200: z.object({ data: z.array(TimelineEntrySchema) }) },
    errors: [404],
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
  annotations: defineRoute({
    operationId: 'getAnnotations',
    method: 'get',
    path: '/media/{mediaId}/annotations',
    summary: 'Markup revisions of a photo, with the current or a requested revision',
    tags: ['Media'],
    access: read,
    request: { params: mediaParams, query: AnnotationQuerySchema },
    responses: { 200: AnnotationHistorySchema },
    errors: [404],
  }),
  annotate: defineRoute({
    operationId: 'saveAnnotations',
    method: 'post',
    path: '/media/{mediaId}/annotations',
    summary: 'Save markup as a new revision; the original photo is never changed (VIS-009)',
    tags: ['Media'],
    access: upload,
    request: { params: mediaParams, body: SaveAnnotationSchema },
    responses: { 201: AnnotationRevisionSchema },
    errors: [404, 409],
  }),
  comparisons: defineRoute({
    operationId: 'listComparisons',
    method: 'get',
    path: '/projects/{projectId}/comparisons',
    summary: 'Before/after pairs in report order (VIS-007)',
    tags: ['Projects'],
    access: read,
    request: { params: projectParams },
    responses: { 200: z.object({ data: z.array(ComparisonSchema) }) },
    errors: [404],
  }),
  createComparison: defineRoute({
    operationId: 'createComparison',
    method: 'post',
    path: '/media/comparisons',
    summary: 'Pair a before photo with an after photo in one project',
    tags: ['Media'],
    access: upload,
    request: { body: CreateComparisonSchema },
    responses: { 201: ComparisonSchema },
    errors: [409],
  }),
  updateComparison: defineRoute({
    operationId: 'updateComparison',
    method: 'patch',
    path: '/media/comparisons/{comparisonId}',
    summary:
      'Edit a pair (its creator or `media.manage`); approving it for customers needs `media.manage`',
    tags: ['Media'],
    access: upload,
    request: { params: comparisonParams, body: UpdateComparisonSchema },
    responses: { 200: ComparisonSchema },
    errors: [404, 409],
  }),
  archiveComparison: defineRoute({
    operationId: 'archiveComparison',
    method: 'post',
    path: '/media/comparisons/{comparisonId}/archive',
    summary: 'Archive a pair; the photos stay in the project',
    tags: ['Media'],
    access: upload,
    request: { params: comparisonParams, body: VersionOnlySchema },
    responses: { 200: ComparisonSchema },
    errors: [404, 409],
  }),
  feed: defineRoute({
    operationId: 'mediaFeed',
    method: 'get',
    path: '/media',
    summary: 'Company feed of recent photos, videos and files (C.5.5)',
    tags: ['Media'],
    access: read,
    request: { query: MediaFeedQuerySchema },
    responses: {
      200: z.object({ data: z.array(FeedItemSchema), nextCursor: z.string().nullable() }),
    },
  }),
  bulk: defineRoute({
    operationId: 'bulkMediaAction',
    method: 'post',
    path: '/media/bulk-actions',
    summary: 'Apply one action to many assets, reporting each result (VIS-013)',
    tags: ['Media'],
    access: upload,
    request: { body: BulkActionSchema },
    responses: { 200: BulkResultSchema },
    errors: [404, 409],
  }),
  bulkDownload: defineRoute({
    operationId: 'bulkDownloadMedia',
    method: 'post',
    path: '/media/bulk-download',
    summary: 'Short-lived links to save the originals of a selection; each is audited (VIS-013)',
    tags: ['Media'],
    access: read,
    request: { body: BulkDownloadSchema },
    responses: { 200: BulkDownloadResultSchema },
  }),
  albums: defineRoute({
    operationId: 'listAlbums',
    method: 'get',
    path: '/projects/{projectId}/albums',
    summary: 'Albums in a project',
    tags: ['Projects'],
    access: read,
    request: { params: projectParams },
    responses: { 200: z.object({ data: z.array(AlbumSchema) }) },
    errors: [404],
  }),
  createAlbum: defineRoute({
    operationId: 'createAlbum',
    method: 'post',
    path: '/projects/{projectId}/albums',
    summary: 'Create an album in a project',
    tags: ['Projects'],
    access: upload,
    request: { params: projectParams, body: CreateAlbumSchema },
    responses: { 201: AlbumSchema },
    errors: [404, 409],
  }),
  updateAlbum: defineRoute({
    operationId: 'updateAlbum',
    method: 'patch',
    path: '/albums/{albumId}',
    summary: 'Rename or describe an album (its creator or `media.manage`)',
    tags: ['Projects'],
    access: upload,
    request: { params: albumParams, body: UpdateAlbumSchema },
    responses: { 200: AlbumSchema },
    errors: [404, 409],
  }),
  archiveAlbum: defineRoute({
    operationId: 'archiveAlbum',
    method: 'post',
    path: '/albums/{albumId}/archive',
    summary: 'Archive an album; its photos stay in the project',
    tags: ['Projects'],
    access: upload,
    request: { params: albumParams, body: VersionOnlySchema },
    responses: { 200: AlbumSchema },
    errors: [404, 409],
  }),
};
