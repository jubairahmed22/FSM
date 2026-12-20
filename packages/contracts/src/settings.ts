import { z } from 'zod';
import {
  DATE_FORMATS,
  DEPOSIT_POLICIES,
  PAYMENT_PROVIDERS,
  TIME_FORMATS,
  WATERMARK_OPACITY,
  WATERMARK_POSITIONS,
  WATERMARK_SCALE,
  businessHoursProblems,
} from '@fsm/domain';
import { DecimalAmountSchema, TaxRateSchema } from './catalog.js';
import { CreateOrganizationSchema } from './organizations.js';
import { defineRoute } from './route.js';

const BusinessDaySchema = z.object({
  day: z.int().min(1).max(7),
  open: z.boolean(),
  start: z.string(),
  end: z.string(),
});

/** Monday to Sunday, in order; closing after opening on open days (ORG-002). */
export const BusinessHoursSchema = z
  .array(BusinessDaySchema)
  .superRefine((week, ctx) => {
    for (const problem of businessHoursProblems(
      week as Parameters<typeof businessHoursProblems>[0],
    )) {
      ctx.addIssue({
        code: 'custom',
        path: [problem.index, problem.field],
        message: problem.message,
      });
    }
  })
  .meta({ id: 'BusinessHours' });

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => (v === '' ? null : v));

const optionalEmail = z
  .union([z.email().max(254), z.literal('')])
  .nullable()
  .transform((v) => (v ? v.toLowerCase() : null));

export const PostalAddressSchema = z
  .object({
    line1: z.string().trim().min(1).max(200),
    line2: z.string().trim().max(200).optional(),
    city: z.string().trim().min(1).max(100),
    region: z.string().trim().max(100).optional(),
    postalCode: z.string().trim().max(20).optional(),
    countryCode: z.string().regex(/^[A-Z]{2}$/, 'ISO 3166-1 alpha-2 country code'),
  })
  .meta({ id: 'PostalAddress' });

/** Letters, digits and hyphens, starting with a letter or digit, e.g. "INV-" (CFG-001). */
const DocumentPrefixSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,11}$/, 'Up to 12 letters, digits or hyphens');

export const DOCUMENT_TYPES = ['request', 'quote', 'job', 'invoice'] as const;

export const DocumentPrefixesSchema = z
  .object({
    request: DocumentPrefixSchema,
    quote: DocumentPrefixSchema,
    job: DocumentPrefixSchema,
    invoice: DocumentPrefixSchema,
  })
  .meta({ id: 'DocumentPrefixes' });

const SettingsFields = {
  organization: CreateOrganizationSchema.omit({ slug: true }),
  businessHours: BusinessHoursSchema,
  serviceAddress: PostalAddressSchema.nullable(),
  contactEmail: optionalEmail,
  contactPhone: optionalText(40),
  invoiceEmail: optionalEmail,
  invoicePhone: optionalText(40),
  taxRegistrationNumber: optionalText(50),
  /** How dates and times are shown in the app, emails and new documents (CFG-001). */
  dateFormat: z.enum(DATE_FORMATS),
  timeFormat: z.enum(TIME_FORMATS),
  defaultVisitMinutes: z.int().min(5).max(1440),
  /** Changing a prefix affects new documents only; numbering continues from the current value. */
  documentPrefixes: DocumentPrefixesSchema,
  documentFooter: optionalText(1000),
  /** Percentage applied to new quotes, e.g. "8.875" (tax rules wait for D-1). */
  defaultTaxRate: TaxRateSchema,
  /** Days a new quote stays valid (QUO-001). */
  quoteValidityDays: z.int().min(1).max(365),
  /** Days after issue that a new invoice is due (FIN-001). 0 means due on receipt. */
  invoiceDueDays: z.int().min(0).max(365),
  /** QUO-007: `before_job` stops a quote with an unpaid deposit becoming a job without a reason. */
  depositPolicy: z.enum(DEPOSIT_POLICIES),
  /** FIN-006 / CUS-003: let customers pay issued invoices online through the payment provider. */
  onlinePayments: z.boolean(),
  /**
   * FIN-007: refunds of at least this amount need a second person to approve them. Null (the
   * default) turns the approval step off.
   */
  refundApprovalThreshold: DecimalAmountSchema.nullable(),
  /**
   * PRD 5.2: quotes totalling at least this need someone with "Approve quotes internally" before
   * they are sent. Null (the default) turns the approval step off.
   */
  quoteApprovalThreshold: DecimalAmountSchema.nullable(),
};

export const BusinessSettingsSchema = z
  .object({
    ...SettingsFields,
    organization: SettingsFields.organization.extend({ slug: z.string() }),
    /** What the next document of each type will be numbered, e.g. "INV-0042". */
    nextDocumentNumbers: z.object({
      request: z.string(),
      quote: z.string(),
      job: z.string(),
      invoice: z.string(),
    }),
    /** The payment provider this server is configured with, or null (no online payments). */
    paymentProvider: z.enum(PAYMENT_PROVIDERS).nullable(),
    /** Short-lived URL of the current logo, or null. Changed through the logo routes. */
    logoUrl: z.string().nullable(),
    /** Increments on every save; send it back to detect concurrent edits. */
    version: z.int(),
    updatedAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'BusinessSettings' });

export const UpdateBusinessSettingsSchema = z
  .object({ ...SettingsFields, version: z.int().min(1) })
  // Added in Sprint 5; older clients may omit them and keep the stored values.
  .partial({
    defaultTaxRate: true,
    quoteValidityDays: true,
    invoiceDueDays: true,
    depositPolicy: true,
    onlinePayments: true,
    refundApprovalThreshold: true,
    quoteApprovalThreshold: true,
  })
  .meta({ id: 'UpdateBusinessSettings' });

export const LOGO_CONTENT_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const LOGO_MAX_BYTES = 2 * 1024 * 1024;

export const LogoUploadRequestSchema = z
  .object({
    // SVG is excluded: it can carry script and is rendered inside documents and emails.
    contentType: z.enum(LOGO_CONTENT_TYPES),
    sizeBytes: z
      .int()
      .min(1)
      .max(LOGO_MAX_BYTES, `Logos can be up to ${LOGO_MAX_BYTES / 1024 / 1024} MB`),
  })
  .meta({ id: 'LogoUploadRequest' });

export const PresignedUploadSchema = z
  .object({
    /** PUT the file here with exactly these headers. */
    uploadUrl: z.string(),
    method: z.literal('PUT'),
    headers: z.record(z.string(), z.string()),
    /** Pass back to confirm the upload. */
    uploadKey: z.string(),
    expiresAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'PresignedUpload' });

export const ConfirmLogoSchema = z
  .object({ uploadKey: z.string().min(1).max(300) })
  .meta({ id: 'ConfirmLogo' });

export const LogoSchema = z.object({ logoUrl: z.string() }).meta({ id: 'Logo' });

// ---- Logo watermark (VIS-010) --------------------------------------------------------------------

const WatermarkFields = {
  position: z.enum(WATERMARK_POSITIONS),
  /** Logo width as a percentage of the photo's width. */
  scalePercent: z.int().min(WATERMARK_SCALE.min).max(WATERMARK_SCALE.max),
  opacityPercent: z.int().min(WATERMARK_OPACITY.min).max(WATERMARK_OPACITY.max),
};

/** How the logo is drawn on customer-facing copies of photos, as frozen into an export. */
export const WatermarkSettingsSchema = z.object(WatermarkFields).meta({ id: 'WatermarkSettings' });

export const WatermarkProfileSchema = z
  .object({
    ...WatermarkFields,
    /** False until a logo is uploaded: nothing can be watermarked without one. */
    logoReady: z.boolean(),
    /** 0 until the profile is first saved. */
    version: z.int().min(0),
  })
  .meta({ id: 'WatermarkProfile' });

export const UpdateWatermarkProfileSchema = z
  .object({ ...WatermarkFields, version: z.int().min(0) })
  .meta({ id: 'UpdateWatermarkProfile' });

export type WatermarkSettings = z.infer<typeof WatermarkSettingsSchema>;
export type WatermarkProfile = z.infer<typeof WatermarkProfileSchema>;
export type UpdateWatermarkProfileInput = z.output<typeof UpdateWatermarkProfileSchema>;

export type BusinessSettings = z.infer<typeof BusinessSettingsSchema>;
export type UpdateBusinessSettingsInput = z.output<typeof UpdateBusinessSettingsSchema>;

export const settingsRoutes = {
  getBusiness: defineRoute({
    operationId: 'getBusinessSettings',
    method: 'get',
    path: '/settings/business',
    summary: 'Business details, hours and formatting preferences (ORG-002, CFG-001)',
    tags: ['Settings'],
    // Every member needs hours and formatting preferences; only managers may change them.
    access: { kind: 'organization' },
    responses: { 200: BusinessSettingsSchema },
  }),
  updateBusiness: defineRoute({
    operationId: 'updateBusinessSettings',
    method: 'put',
    path: '/settings/business',
    summary: 'Replace business settings; 409 if someone else saved since `version`',
    tags: ['Settings'],
    access: { kind: 'organization', permission: 'organization.settings.manage' },
    request: { body: UpdateBusinessSettingsSchema },
    responses: { 200: BusinessSettingsSchema },
    errors: [409],
  }),
  presignLogo: defineRoute({
    operationId: 'presignLogoUpload',
    method: 'post',
    path: '/settings/branding/logo/upload-url',
    summary: 'Presigned URL for uploading a logo (PNG, JPEG or WebP, up to 2 MB) (ORG-004)',
    tags: ['Settings'],
    access: { kind: 'organization', permission: 'organization.settings.manage' },
    request: { body: LogoUploadRequestSchema },
    responses: { 201: PresignedUploadSchema },
  }),
  confirmLogo: defineRoute({
    operationId: 'setLogo',
    method: 'put',
    path: '/settings/branding/logo',
    summary: 'Use an uploaded file as the logo after checking its size, type and content',
    tags: ['Settings'],
    access: { kind: 'organization', permission: 'organization.settings.manage' },
    request: { body: ConfirmLogoSchema },
    responses: { 200: LogoSchema },
  }),
  getWatermark: defineRoute({
    operationId: 'getWatermarkProfile',
    method: 'get',
    path: '/settings/branding/watermark',
    summary: 'How the logo is placed on watermarked photo copies (VIS-010)',
    tags: ['Settings'],
    access: { kind: 'organization' },
    responses: { 200: WatermarkProfileSchema },
  }),
  updateWatermark: defineRoute({
    operationId: 'updateWatermarkProfile',
    method: 'put',
    path: '/settings/branding/watermark',
    summary:
      'Change the logo position, size and opacity; 409 if someone else saved since `version`',
    tags: ['Settings'],
    access: { kind: 'organization', permission: 'organization.settings.manage' },
    request: { body: UpdateWatermarkProfileSchema },
    responses: { 200: WatermarkProfileSchema },
    errors: [409],
  }),
  removeLogo: defineRoute({
    operationId: 'removeLogo',
    method: 'delete',
    path: '/settings/branding/logo',
    summary: 'Remove the logo; issued documents keep their own copy',
    tags: ['Settings'],
    access: { kind: 'organization', permission: 'organization.settings.manage' },
    responses: { 204: null },
  }),
} as const;
