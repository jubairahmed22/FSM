import { z } from 'zod';
import { businessHoursProblems } from '@fsm/domain';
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

const SettingsFields = {
  organization: CreateOrganizationSchema.omit({ slug: true }),
  businessHours: BusinessHoursSchema,
  serviceAddress: PostalAddressSchema.nullable(),
  contactEmail: optionalEmail,
  contactPhone: optionalText(40),
  invoiceEmail: optionalEmail,
  invoicePhone: optionalText(40),
  taxRegistrationNumber: optionalText(50),
  dateFormat: z.enum(['locale', 'dmy', 'mdy', 'ymd']),
  timeFormat: z.enum(['locale', '12h', '24h']),
  defaultVisitMinutes: z.int().min(5).max(1440),
};

export const BusinessSettingsSchema = z
  .object({
    ...SettingsFields,
    organization: SettingsFields.organization.extend({ slug: z.string() }),
    /** Increments on every save; send it back to detect concurrent edits. */
    version: z.int(),
    updatedAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'BusinessSettings' });

export const UpdateBusinessSettingsSchema = z
  .object({ ...SettingsFields, version: z.int().min(1) })
  .meta({ id: 'UpdateBusinessSettings' });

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
} as const;
