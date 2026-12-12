import { z } from 'zod';
import {
  DATE_FORMATS,
  REPORT_MAX_ITEMS,
  REPORT_PDF_STATUSES,
  REPORT_REVISION_STATES,
  REPORT_SIGNATURE_INTENTS,
  REPORT_TEMPLATES,
  TIME_FORMATS,
} from '@fsm/domain';
import { SIGNER_ROLES } from './checklists.js';
import { AnnotationObjectSchema } from './projects.js';
import { defineRoute } from './route.js';
import { PostalAddressSchema, WatermarkSettingsSchema } from './settings.js';

const Instant = z.iso.datetime({ offset: true });
const IsoDate = z.iso.date();
const Ref = z.object({ id: z.uuid(), name: z.string() });
const Version = z.int().min(1);
const Caption = z.string().trim().max(2000);

// ---- Drafts ------------------------------------------------------------------------------------

export const ReportItemInputSchema = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('photo'), mediaId: z.uuid(), caption: Caption.default('') }),
    z.object({
      kind: z.literal('comparison'),
      comparisonId: z.uuid(),
      caption: Caption.default(''),
    }),
  ])
  .meta({ id: 'ReportItemInput' });

const Items = z
  .array(ReportItemInputSchema)
  .max(REPORT_MAX_ITEMS, `A report can have up to ${REPORT_MAX_ITEMS} items`);

const EditableFields = {
  template: z.enum(REPORT_TEMPLATES),
  title: z.string().trim().min(1, 'Give the report a title').max(200),
  summary: z.string().trim().max(10000),
  includeJobFacts: z.boolean(),
  /** VIS-010: draw the company logo on every photo in the PDF. Needs a logo. */
  watermark: z.boolean(),
  /** The complete, ordered list of items; it replaces the current items. */
  items: Items,
};

/** VIS-021: a report draft of a project. */
export const CreateReportSchema = z
  .object({
    ...EditableFields,
    summary: EditableFields.summary.default(''),
    includeJobFacts: EditableFields.includeJobFacts.default(true),
    watermark: EditableFields.watermark.default(false),
    items: Items.default([]),
  })
  .meta({ id: 'CreateReport' });

export const UpdateReportSchema = z
  .object(EditableFields)
  .partial()
  .extend({ version: Version })
  .meta({ id: 'UpdateReport' });

/** Photos chosen elsewhere (a selection) added to the end of a draft (VIS-013). */
export const AddReportPhotosSchema = z
  .object({ mediaIds: z.array(z.uuid()).min(1).max(100), version: Version })
  .meta({ id: 'AddReportPhotos' });

export const GenerateReportSchema = z.object({ version: Version }).meta({ id: 'GenerateReport' });

export const RevokeReportRevisionSchema = z
  .object({ reason: z.string().trim().min(1, 'Give a reason').max(1000) })
  .meta({ id: 'RevokeReportRevision' });

// ---- Signatures (VIS-025) ----------------------------------------------------------------------

export const SignReportRevisionSchema = z
  .object({
    signerName: z.string().trim().min(1, 'Enter the signer’s name').max(120),
    signerRole: z.enum(SIGNER_ROLES),
    intent: z.enum(REPORT_SIGNATURE_INTENTS),
    /** The words shown to the signer above the signature box. */
    statement: z.string().trim().min(1, 'Write what the signer is agreeing to').max(2000),
    /** The signer ticked the consent to sign electronically; its wording is stored with it. */
    consent: z.literal(true, 'The signer must agree to sign electronically'),
    /** PNG as base64 (no data: prefix), at most about 300 KB decoded. */
    imagePng: z
      .string()
      .max(400_000)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Send the PNG as base64'),
  })
  .meta({ id: 'SignReportRevision' });

export const ReportSignatureSummarySchema = z
  .object({
    id: z.uuid(),
    signerName: z.string(),
    signerRole: z.enum(SIGNER_ROLES),
    intent: z.enum(REPORT_SIGNATURE_INTENTS),
    signedAt: Instant,
  })
  .meta({ id: 'ReportSignatureSummary' });

/** The full evidence of one signature. */
export const ReportSignatureSchema = ReportSignatureSummarySchema.extend({
  revision: z.int(),
  /** SHA-256 of the exact PDF that was signed. */
  documentSha256: z.string(),
  statement: z.string(),
  consentText: z.string(),
  /** `data:image/png;base64,…` */
  image: z.string(),
  imageSha256: z.string(),
  capturedBy: Ref.nullable(),
  /** Set when the recipient signed remotely through this share link. */
  shareLink: z.object({ id: z.uuid(), title: z.string() }).nullable(),
  ipAddress: z.string().nullable(),
  userAgent: z.string().nullable(),
}).meta({ id: 'ReportSignature' });

export const ReportItemSchema = z
  .discriminatedUnion('kind', [
    z.object({
      kind: z.literal('photo'),
      mediaId: z.uuid(),
      caption: z.string(),
      /** False when the photo was archived or is not ready; it is skipped when generating. */
      available: z.boolean(),
      thumbnailUrl: z.string().nullable(),
    }),
    z.object({
      kind: z.literal('comparison'),
      comparisonId: z.uuid(),
      caption: z.string(),
      available: z.boolean(),
      beforeThumbnailUrl: z.string().nullable(),
      afterThumbnailUrl: z.string().nullable(),
    }),
  ])
  .meta({ id: 'ReportItem' });

export const ReportRevisionSummarySchema = z
  .object({
    id: z.uuid(),
    revision: z.int(),
    state: z.enum(REPORT_REVISION_STATES),
    pdfStatus: z.enum(REPORT_PDF_STATUSES),
    pdfFailure: z.string().nullable(),
    itemCount: z.int(),
    createdBy: Ref.nullable(),
    createdAt: Instant,
    reviewedBy: Ref.nullable(),
    reviewedAt: Instant.nullable(),
    revokedReason: z.string().nullable(),
    /** Share links of this revision that still work. */
    activeLinks: z.int(),
    allowedActions: z.array(z.enum(['approve', 'revoke', 'share', 'sign'])),
    /** VIS-025: who signed this revision, oldest first. */
    signatures: z.array(ReportSignatureSummarySchema),
  })
  .meta({ id: 'ReportRevisionSummary' });

export const ReportSummarySchema = z
  .object({
    id: z.uuid(),
    projectId: z.uuid(),
    template: z.enum(REPORT_TEMPLATES),
    title: z.string(),
    itemCount: z.int(),
    latestRevision: z
      .object({
        revision: z.int(),
        state: z.enum(REPORT_REVISION_STATES),
        pdfStatus: z.enum(REPORT_PDF_STATUSES),
      })
      .nullable(),
    approvedRevision: z.int().nullable(),
    updatedAt: Instant,
  })
  .meta({ id: 'ReportSummary' });

export const ReportSchema = z
  .object({
    id: z.uuid(),
    project: z.object({ id: z.uuid(), title: z.string() }),
    template: z.enum(REPORT_TEMPLATES),
    title: z.string(),
    summary: z.string(),
    includeJobFacts: z.boolean(),
    watermark: z.boolean(),
    items: z.array(ReportItemSchema),
    /** Newest first. */
    revisions: z.array(ReportRevisionSummarySchema),
    createdBy: Ref.nullable(),
    createdAt: Instant,
    updatedAt: Instant,
    version: z.int(),
  })
  .meta({ id: 'Report' });

export const AddReportPhotosResultSchema = z
  .object({
    report: ReportSchema,
    added: z.array(z.uuid()),
    /** Photos left out, each with the reason. */
    skipped: z.array(z.object({ id: z.uuid(), code: z.string(), message: z.string() })),
  })
  .meta({ id: 'AddReportPhotosResult' });

// ---- Generated content (customer-facing) -------------------------------------------------------

export const ReportPhotoSchema = z.object({
  mediaId: z.uuid(),
  /** Short-lived URL of the preview image; null if it can no longer be shown. */
  imageUrl: z.string().nullable(),
  width: z.int().nullable(),
  height: z.int().nullable(),
  capturedAt: Instant.nullable(),
  /** Markup the team marked as shareable, frozen at generation. */
  annotations: z.array(AnnotationObjectSchema),
});

/**
 * The frozen report (C.5.7). It never contains internal notes, prices, GPS or employee data
 * beyond the preparer's name.
 */
export const ReportContentSchema = z
  .object({
    template: z.enum(REPORT_TEMPLATES),
    title: z.string(),
    summary: z.string(),
    generatedOn: IsoDate,
    locale: z.string(),
    timezone: z.string(),
    /** The organization's formats when the report was generated (CFG-001). */
    dateFormat: z.enum(DATE_FORMATS),
    timeFormat: z.enum(TIME_FORMATS),
    revision: z.int(),
    preparedBy: z.string(),
    business: z.object({
      name: z.string(),
      address: PostalAddressSchema.nullable(),
      email: z.string().nullable(),
      phone: z.string().nullable(),
      logoUrl: z.string().nullable(),
    }),
    customer: z.object({ name: z.string(), location: z.string().nullable() }),
    job: z.object({ number: z.string(), title: z.string() }).nullable(),
    /** VIS-010: the logo placement frozen at generation; null when the PDF has no watermark. */
    watermark: WatermarkSettingsSchema.nullable().default(null),
    items: z.array(
      z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('photo'), caption: z.string(), photo: ReportPhotoSchema }),
        z.object({
          kind: z.literal('comparison'),
          caption: z.string(),
          before: ReportPhotoSchema,
          after: ReportPhotoSchema,
        }),
      ]),
    ),
  })
  .meta({ id: 'ReportContent' });

export const ReportRevisionSchema = ReportRevisionSummarySchema.extend({
  reportId: z.uuid(),
  content: ReportContentSchema,
  /** SHA-256 of the rendered PDF; null until it is ready. */
  pdfSha256: z.string().nullable(),
  signatureEvidence: z.array(ReportSignatureSchema),
}).meta({ id: 'ReportRevision' });

export type CreateReportInput = z.output<typeof CreateReportSchema>;
export type UpdateReportInput = z.output<typeof UpdateReportSchema>;
export type AddReportPhotosInput = z.output<typeof AddReportPhotosSchema>;
export type AddReportPhotosResult = z.infer<typeof AddReportPhotosResultSchema>;
export type ReportItemInput = z.output<typeof ReportItemInputSchema>;
export type ReportItem = z.infer<typeof ReportItemSchema>;
export type Report = z.infer<typeof ReportSchema>;
export type ReportSummary = z.infer<typeof ReportSummarySchema>;
export type ReportRevisionSummary = z.infer<typeof ReportRevisionSummarySchema>;
export type ReportRevision = z.infer<typeof ReportRevisionSchema>;
export type ReportContent = z.infer<typeof ReportContentSchema>;
export type SignReportRevisionInput = z.output<typeof SignReportRevisionSchema>;
export type ReportSignature = z.infer<typeof ReportSignatureSchema>;
export type ReportSignatureSummary = z.infer<typeof ReportSignatureSummarySchema>;

const readAccess = {
  kind: 'organization',
  anyPermission: ['project.read', 'project.read_assigned'],
} as const;
const create = { kind: 'organization', permission: 'report.create' } as const;
const approve = { kind: 'organization', permission: 'report.approve' } as const;
const reportParams = z.object({ reportId: z.uuid() });
const revisionParams = z.object({ reportId: z.uuid(), revision: z.coerce.number().int().min(1) });
const PdfSchema = z.string().meta({ format: 'binary' });

export const reportRoutes = {
  list: defineRoute({
    operationId: 'listProjectReports',
    method: 'get',
    path: '/projects/{projectId}/reports',
    summary: 'Photo reports of a project, newest first (VIS-021)',
    tags: ['Reports'],
    access: readAccess,
    request: { params: z.object({ projectId: z.uuid() }) },
    responses: { 200: z.object({ data: z.array(ReportSummarySchema) }) },
    errors: [404],
  }),
  create: defineRoute({
    operationId: 'createReport',
    method: 'post',
    path: '/projects/{projectId}/reports',
    summary: 'Start a photo report from a template with selected photos and pairs',
    tags: ['Reports'],
    access: create,
    request: { params: z.object({ projectId: z.uuid() }), body: CreateReportSchema },
    responses: { 201: ReportSchema },
    errors: [404],
  }),
  get: defineRoute({
    operationId: 'getReport',
    method: 'get',
    path: '/reports/{reportId}',
    summary: 'A report draft with its items and revisions',
    tags: ['Reports'],
    access: readAccess,
    request: { params: reportParams },
    responses: { 200: ReportSchema },
    errors: [404],
  }),
  update: defineRoute({
    operationId: 'updateReport',
    method: 'patch',
    path: '/reports/{reportId}',
    summary: 'Edit the draft; generated revisions do not change',
    tags: ['Reports'],
    access: create,
    request: { params: reportParams, body: UpdateReportSchema },
    responses: { 200: ReportSchema },
    errors: [404, 409],
  }),
  addPhotos: defineRoute({
    operationId: 'addReportPhotos',
    method: 'post',
    path: '/reports/{reportId}/photos',
    summary: 'Add photos to the end of the draft, skipping any that cannot go in',
    tags: ['Reports'],
    access: create,
    request: { params: reportParams, body: AddReportPhotosSchema },
    responses: { 200: AddReportPhotosResultSchema },
    errors: [404, 409],
  }),
  generate: defineRoute({
    operationId: 'generateReportRevision',
    method: 'post',
    path: '/reports/{reportId}/revisions',
    summary: 'Freeze the draft as a new revision for review; the PDF is rendered in the background',
    tags: ['Reports'],
    access: create,
    request: { params: reportParams, body: GenerateReportSchema },
    responses: { 201: ReportSchema },
    errors: [404, 409],
  }),
  revision: defineRoute({
    operationId: 'getReportRevision',
    method: 'get',
    path: '/reports/{reportId}/revisions/{revision}',
    summary: 'A generated revision with its frozen content',
    tags: ['Reports'],
    access: readAccess,
    request: { params: revisionParams },
    responses: { 200: ReportRevisionSchema },
    errors: [404],
  }),
  pdf: defineRoute({
    operationId: 'getReportRevisionPdf',
    method: 'get',
    path: '/reports/{reportId}/revisions/{revision}/pdf',
    summary: 'The rendered PDF of a revision',
    tags: ['Reports'],
    access: readAccess,
    request: { params: revisionParams },
    produces: 'application/pdf',
    responses: { 200: PdfSchema },
    errors: [404, 409],
  }),
  approve: defineRoute({
    operationId: 'approveReportRevision',
    method: 'post',
    path: '/reports/{reportId}/revisions/{revision}/approve',
    summary: 'Approve a rendered revision; the previously approved one is superseded',
    tags: ['Reports'],
    access: approve,
    request: { params: revisionParams },
    responses: { 200: ReportSchema },
    errors: [404, 409],
  }),
  sign: defineRoute({
    operationId: 'signReportRevision',
    method: 'post',
    path: '/reports/{reportId}/revisions/{revision}/signatures',
    summary:
      'Record a signature on the approved revision, with signer, intent, consent and the PDF hash (VIS-025)',
    tags: ['Reports'],
    access: create,
    request: { params: revisionParams, body: SignReportRevisionSchema },
    responses: { 201: ReportRevisionSchema },
    errors: [404, 409],
  }),
  revoke: defineRoute({
    operationId: 'revokeReportRevision',
    method: 'post',
    path: '/reports/{reportId}/revisions/{revision}/revoke',
    summary:
      'Withdraw a revision with a reason; its share links stop working. A signed revision cannot be revoked',
    tags: ['Reports'],
    access: approve,
    request: { params: revisionParams, body: RevokeReportRevisionSchema },
    responses: { 200: ReportSchema },
    errors: [404, 409],
  }),
} as const;
