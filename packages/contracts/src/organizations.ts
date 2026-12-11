import { z } from 'zod';
import { DATE_FORMATS, TIME_FORMATS } from '@fsm/domain';
import { defineRoute } from './route.js';

const timeZones = new Set(Intl.supportedValuesOf('timeZone'));
const currencies = new Set(Intl.supportedValuesOf('currency'));

const isLocale = (value: string) => {
  try {
    return Intl.getCanonicalLocales(value).length === 1;
  } catch {
    return false;
  }
};

/**
 * ORG-001 organization defaults. Validated against the runtime's Intl data so the API never
 * stores a time zone, currency or locale it cannot format.
 */
export const CreateOrganizationSchema = z
  .object({
    name: z.string().trim().min(2).max(200).describe('Legal name, shown on issued documents'),
    displayName: z.string().trim().min(2).max(100),
    slug: z
      .string()
      .regex(
        /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/,
        'Use 3–63 lowercase letters, digits or hyphens',
      ),
    countryCode: z.string().regex(/^[A-Z]{2}$/, 'ISO 3166-1 alpha-2 country code'),
    defaultCurrency: z
      .string()
      .refine((v) => currencies.has(v), 'Unsupported ISO 4217 currency code'),
    timezone: z.string().refine((v) => timeZones.has(v), 'Unknown IANA time zone'),
    locale: z.string().refine(isLocale, 'Invalid BCP 47 locale'),
  })
  .meta({ id: 'CreateOrganization' });

export type CreateOrganizationInput = z.infer<typeof CreateOrganizationSchema>;

export const OrganizationSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    displayName: z.string(),
    slug: z.string(),
    countryCode: z.string(),
    defaultCurrency: z.string(),
    timezone: z.string(),
    locale: z.string(),
    status: z.enum(['active', 'suspended', 'closed']),
  })
  .meta({ id: 'Organization' });

export const CurrentOrganizationSchema = OrganizationSchema.extend({
  /** How the app shows dates and times for this organization (ORG-002, CFG-001). */
  dateFormat: z.enum(DATE_FORMATS),
  timeFormat: z.enum(TIME_FORMATS),
  membership: z.object({
    id: z.uuid(),
    role: z.object({ id: z.uuid(), name: z.string(), systemKey: z.string().nullable() }),
    /** Convenience for UI gating only; the API re-checks every permission (PRD 5.3). */
    permissions: z.array(z.string()),
  }),
}).meta({ id: 'CurrentOrganization' });

export type Organization = z.infer<typeof OrganizationSchema>;
export type CurrentOrganization = z.infer<typeof CurrentOrganizationSchema>;

export const organizationRoutes = {
  create: defineRoute({
    operationId: 'createOrganization',
    method: 'post',
    path: '/organizations',
    summary: 'Create an organization; the caller becomes its owner (ORG-001)',
    tags: ['Organizations'],
    access: { kind: 'authenticated' },
    request: { body: CreateOrganizationSchema },
    responses: { 201: OrganizationSchema },
    errors: [409],
  }),
  current: defineRoute({
    operationId: 'getCurrentOrganization',
    method: 'get',
    path: '/organizations/current',
    summary: 'The organization named by X-Organization-Id, with the caller’s role',
    tags: ['Organizations'],
    access: { kind: 'organization' },
    responses: { 200: CurrentOrganizationSchema },
  }),
} as const;
