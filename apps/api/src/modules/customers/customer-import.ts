import {
  CreateCustomerSchema,
  type CreateCustomerInput,
  type CustomerImportField,
  type CustomerImportRow,
} from '@fsm/contracts';

export type ImportFieldError = { field: string; message: string };
export type ParsedImportRow =
  { ok: true; input: CreateCustomerInput } | { ok: false; errors: ImportFieldError[] };

const LOCATION_FIELDS: Partial<Record<CustomerImportField, string>> = {
  locationName: 'name',
  line1: 'line1',
  line2: 'line2',
  city: 'city',
  region: 'region',
  postalCode: 'postalCode',
  accessInstructions: 'accessInstructions',
};
/** Location path segment -> template column, for error messages. */
const LOCATION_COLUMNS: Record<string, string> = {
  ...Object.fromEntries(Object.entries(LOCATION_FIELDS).map(([column, key]) => [key, column])),
  countryCode: 'countryCode',
};

const TYPE_WORDS: Record<string, 'individual' | 'business'> = {
  individual: 'individual',
  person: 'individual',
  residential: 'individual',
  homeowner: 'individual',
  business: 'business',
  company: 'business',
  commercial: 'business',
};
const YES = new Set(['yes', 'y', 'true', '1']);
const NO = new Set(['no', 'n', 'false', '0']);

const clean = (v: string | undefined) => (v ?? '').trim();

/**
 * Turns one mapped CSV row into create-customer input, using the same schema as the form, so an
 * imported customer obeys exactly the rules a typed-in one does. Blank cells mean "not set".
 */
export function parseImportRow(
  row: CustomerImportRow,
  defaults: { countryCode: string },
): ParsedImportRow {
  const errors: ImportFieldError[] = [];
  const firstName = clean(row.firstName);
  const lastName = clean(row.lastName);
  const companyName = clean(row.companyName);

  const typeWord = clean(row.customerType).toLowerCase();
  let customerType: 'individual' | 'business';
  if (typeWord) {
    const mapped = TYPE_WORDS[typeWord];
    if (!mapped) {
      errors.push({ field: 'customerType', message: 'Use "individual" or "business"' });
    }
    customerType = mapped ?? 'individual';
  } else {
    // Blank type: a row with only a company name is a business; anything else is a person.
    customerType = companyName && !firstName && !lastName ? 'business' : 'individual';
  }

  const consent = clean(row.serviceEmails).toLowerCase();
  let serviceEmails = true;
  if (consent) {
    if (YES.has(consent)) serviceEmails = true;
    else if (NO.has(consent)) serviceEmails = false;
    else errors.push({ field: 'serviceEmails', message: 'Use yes or no' });
  }

  const tags = clean(row.tags)
    .split(/[;,]/)
    .map((t) => t.trim())
    .filter(Boolean);

  const location: Record<string, string> = {};
  for (const [column, key] of Object.entries(LOCATION_FIELDS)) {
    const value = clean(row[column as CustomerImportField]);
    if (value) location[key] = value;
  }
  const hasAddress = Boolean(location.line1 || location.city || location.postalCode);

  const candidate = {
    customerType,
    firstName,
    lastName,
    companyName,
    email: clean(row.email),
    phone: clean(row.phone),
    tags,
    internalNotes: clean(row.internalNotes),
    serviceEmails,
    ...(hasAddress
      ? {
          location: {
            ...location,
            countryCode: (clean(row.countryCode) || defaults.countryCode).toUpperCase(),
          },
        }
      : {}),
  };
  const parsed = CreateCustomerSchema.safeParse(candidate);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const [head, sub] = issue.path.map(String);
      const field = head === 'location' && sub ? (LOCATION_COLUMNS[sub] ?? sub) : (head ?? 'row');
      if (!errors.some((e) => e.field === field)) errors.push({ field, message: issue.message });
    }
  }
  if (errors.length > 0 || !parsed.success) return { ok: false, errors };
  return { ok: true, input: parsed.data };
}
