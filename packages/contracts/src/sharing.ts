import { z } from 'zod';
import {
  DATE_FORMATS,
  REPORT_SIGNATURE_INTENTS,
  SHARE_ACCESS_OUTCOMES,
  SHARE_GALLERY_MAX_ITEMS,
  SHARE_LINK_DEFAULT_DAYS,
  SHARE_LINK_KINDS,
  SHARE_LINK_MAX_DAYS,
  SHARE_PASSCODE_MAX,
  SHARE_PASSCODE_MIN,
  TIME_FORMATS,
} from '@fsm/domain';
import { ReportContentSchema, ReportPhotoSchema } from './reports.js';
import { defineRoute } from './route.js';

const Instant = z.iso.datetime({ offset: true });
const Ref = z.object({ id: z.uuid(), name: z.string() });
const PublicToken = z.string().min(20).max(100);

const Recipient = z
  .union([z.email().max(254), z.literal('')])
  .nullable()
  .default(null)
  .transform((v) => (v ? v.toLowerCase() : null))
  .describe('Email the link here; null to only create the link to copy');

const Common = {
  title: z.string().trim().min(1, 'Give the link a title').max(200),
  recipientEmail: Recipient,
  expiresInDays: z
    .int()
    .min(1)
    .max(SHARE_LINK_MAX_DAYS, `Links can last up to ${SHARE_LINK_MAX_DAYS} days`)
    .default(SHARE_LINK_DEFAULT_DAYS),
  passcode: z
    .string()
    .min(SHARE_PASSCODE_MIN, `Use at least ${SHARE_PASSCODE_MIN} characters`)
    .max(SHARE_PASSCODE_MAX)
    .nullable()
    .default(null),
};

/** VIS-019: share an approved report revision or selected photos of a project (C.5.8). */
export const CreateShareLinkSchema = z
  .discriminatedUnion('kind', [
    z.object({
      kind: z.literal('report'),
      reportId: z.uuid(),
      revision: z.int().min(1),
      /** VIS-025: ask the recipient to sign the report, with this intent. */
      signatureIntent: z.enum(REPORT_SIGNATURE_INTENTS).nullable().default(null),
      ...Common,
    }),
    z.object({
      kind: z.literal('gallery'),
      items: z
        .array(
          z.object({
            mediaId: z.uuid(),
            /** Defaults to the photo's caption. */
            caption: z.string().trim().max(2000).nullable().default(null),
          }),
        )
        .min(1, 'Choose at least one photo')
        .max(SHARE_GALLERY_MAX_ITEMS, `A gallery can have up to ${SHARE_GALLERY_MAX_ITEMS} photos`),
      /**
       * VIS-010: show the photos with the business logo drawn on, using the watermark settings
       * at the time of sharing. Needs a logo under Settings → Business.
       */
      watermark: z.boolean().default(false),
      ...Common,
    }),
  ])
  .meta({ id: 'CreateShareLink' });

export const ShareLinkSchema = z
  .object({
    id: z.uuid(),
    projectId: z.uuid(),
    kind: z.enum(SHARE_LINK_KINDS),
    report: z.object({ id: z.uuid(), title: z.string(), revision: z.int() }).nullable(),
    title: z.string(),
    recipientEmail: z.string().nullable(),
    hasPasscode: z.boolean(),
    itemCount: z.int(),
    state: z.enum(['active', 'expired', 'revoked']),
    expiresAt: Instant,
    revokedAt: Instant.nullable(),
    revokedBy: Ref.nullable(),
    createdBy: Ref.nullable(),
    createdAt: Instant,
    lastAccessedAt: Instant.nullable(),
    accessCount: z.int(),
    /** VIS-025: the recipient is asked to sign with this intent; null when not asked. */
    signatureIntent: z.enum(REPORT_SIGNATURE_INTENTS).nullable(),
    signedBy: z.object({ name: z.string(), signedAt: Instant }).nullable(),
    /**
     * VIS-010: progress of the watermarked copies of a watermarked gallery; null for none.
     * `removed` counts copies deleted after the link was turned off or expired.
     */
    watermark: z
      .object({ ready: z.int(), pending: z.int(), failed: z.int(), removed: z.int() })
      .nullable(),
  })
  .meta({ id: 'ShareLink' });

export const ShareLinkDetailSchema = ShareLinkSchema.extend({
  /** Newest first; denied attempts are listed too (C.5.8). */
  access: z.array(z.object({ outcome: z.enum(SHARE_ACCESS_OUTCOMES), at: Instant })),
}).meta({ id: 'ShareLinkDetail' });

export const ShareLinkCreatedSchema = z
  .object({
    link: ShareLinkSchema,
    /** Shown once; the token is not stored and cannot be shown again. */
    url: z.string(),
    emailed: z.boolean(),
  })
  .meta({ id: 'ShareLinkCreated' });

export const PublicShareLookupSchema = z
  .object({
    token: PublicToken,
    passcode: z.string().max(SHARE_PASSCODE_MAX).nullable().default(null),
  })
  .meta({ id: 'PublicShareLookup' });

/** What a recipient sees: no internal notes, GPS, prices or staff details (C.5.8). */
export const PublicShareSchema = z
  .object({
    kind: z.enum(SHARE_LINK_KINDS),
    title: z.string(),
    expiresAt: Instant,
    business: z.object({
      name: z.string(),
      email: z.string().nullable(),
      phone: z.string().nullable(),
      logoUrl: z.string().nullable(),
    }),
    report: ReportContentSchema.nullable(),
    gallery: z
      .object({
        locale: z.string(),
        timezone: z.string(),
        dateFormat: z.enum(DATE_FORMATS),
        timeFormat: z.enum(TIME_FORMATS),
        items: z.array(z.object({ caption: z.string(), photo: ReportPhotoSchema })),
        /** Photos of a watermarked gallery whose logo copy is still being made. */
        preparing: z.int(),
      })
      .nullable(),
    /** VIS-025: present when the business asked the recipient to sign the report. */
    signature: z
      .object({
        intent: z.enum(REPORT_SIGNATURE_INTENTS),
        statement: z.string(),
        consentText: z.string(),
        /** False once the report was replaced by a newer approved revision. */
        open: z.boolean(),
        signed: z.object({ signerName: z.string(), signedAt: Instant }).nullable(),
      })
      .nullable(),
  })
  .meta({ id: 'PublicShare' });

export const PublicShareSignSchema = PublicShareLookupSchema.extend({
  signerName: z.string().trim().min(1, 'Enter your name').max(120),
  consent: z.literal(true, 'Agree to sign electronically first'),
  /** PNG as base64 (no data: prefix), at most about 300 KB decoded. */
  imagePng: z
    .string()
    .max(400_000)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Send the PNG as base64'),
}).meta({ id: 'PublicShareSign' });

export type CreateShareLinkInput = z.output<typeof CreateShareLinkSchema>;
export type ShareLink = z.infer<typeof ShareLinkSchema>;
export type ShareLinkDetail = z.infer<typeof ShareLinkDetailSchema>;
export type ShareLinkCreated = z.infer<typeof ShareLinkCreatedSchema>;
export type PublicShareLookupInput = z.output<typeof PublicShareLookupSchema>;
export type PublicShare = z.infer<typeof PublicShareSchema>;
export type PublicShareSignInput = z.output<typeof PublicShareSignSchema>;

const manage = { kind: 'organization', permission: 'share.manage' } as const;
const linkParams = z.object({ linkId: z.uuid() });
const PdfSchema = z.string().meta({ format: 'binary' });

export const shareRoutes = {
  list: defineRoute({
    operationId: 'listShareLinks',
    method: 'get',
    path: '/projects/{projectId}/share-links',
    summary: 'Share links of a project, newest first (VIS-019)',
    tags: ['Sharing'],
    access: manage,
    request: { params: z.object({ projectId: z.uuid() }) },
    responses: { 200: z.object({ data: z.array(ShareLinkSchema) }) },
    errors: [404],
  }),
  create: defineRoute({
    operationId: 'createShareLink',
    method: 'post',
    path: '/projects/{projectId}/share-links',
    summary: 'Share an approved report revision or selected photos through an expiring link',
    tags: ['Sharing'],
    access: manage,
    request: { params: z.object({ projectId: z.uuid() }), body: CreateShareLinkSchema },
    responses: { 201: ShareLinkCreatedSchema },
    errors: [404, 409],
  }),
  get: defineRoute({
    operationId: 'getShareLink',
    method: 'get',
    path: '/share-links/{linkId}',
    summary: 'A share link with its access history',
    tags: ['Sharing'],
    access: manage,
    request: { params: linkParams },
    responses: { 200: ShareLinkDetailSchema },
    errors: [404],
  }),
  revoke: defineRoute({
    operationId: 'revokeShareLink',
    method: 'post',
    path: '/share-links/{linkId}/revoke',
    summary: 'Turn a share link off at once',
    tags: ['Sharing'],
    access: manage,
    request: { params: linkParams },
    responses: { 200: ShareLinkDetailSchema },
    errors: [404, 409],
  }),
  publicView: defineRoute({
    operationId: 'viewPublicShare',
    method: 'post',
    path: '/public/shares/view',
    summary: 'The shared report or gallery for a link token (and passcode, if set)',
    tags: ['Public'],
    access: { kind: 'public' },
    request: { body: PublicShareLookupSchema },
    responses: { 200: PublicShareSchema },
    errors: [404],
  }),
  publicSign: defineRoute({
    operationId: 'signPublicShare',
    method: 'post',
    path: '/public/shares/sign',
    summary:
      'The recipient signs the shared report when the link asks for it; once per link (VIS-025)',
    tags: ['Public'],
    access: { kind: 'public' },
    request: { body: PublicShareSignSchema },
    responses: { 200: PublicShareSchema },
    errors: [404, 409],
  }),
  publicPdf: defineRoute({
    operationId: 'getPublicSharePdf',
    method: 'post',
    path: '/public/shares/pdf',
    summary: 'The PDF of a shared report; the token travels in the body',
    tags: ['Public'],
    access: { kind: 'public' },
    request: { body: PublicShareLookupSchema },
    produces: 'application/pdf',
    responses: { 200: PdfSchema },
    errors: [404, 409],
  }),
} as const;
