import { z } from 'zod';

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
