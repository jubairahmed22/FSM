import { z } from 'zod';
import { CustomFieldInputSchema, CustomFieldValuesSchema } from './custom-fields.js';
import { defineRoute } from './route.js';

const timeZones = new Set(Intl.supportedValuesOf('timeZone'));

/** Optional text: trimmed, empty string means "not set". */
const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

const optionalEmail = z
  .union([z.email().max(254), z.literal('')])
  .nullish()
  .transform((v) => (v ? v.toLowerCase() : null));

const optionalPhone = z
  .string()
  .trim()
  .max(40)
  .regex(/^[+()\d\s.\-x]*$/, 'Use digits, spaces and + ( ) - . only')
  .refine((v) => v === '' || v.replace(/\D/g, '').length >= 5, 'Enter a complete phone number')
  .nullish()
  .transform((v) => (v ? v : null));

const Tags = z
  .array(z.string().trim().toLowerCase().min(1).max(40))
  .max(20)
  .transform((tags) => [...new Set(tags)].sort());

const Uuid = z.uuid();

// ---- Locations -------------------------------------------------------------------------------

const LocationFields = {
  name: optional(100),
  line1: z.string().trim().min(1, 'Enter the street address').max(200),
  line2: optional(200),
  city: z.string().trim().min(1, 'Enter the city').max(100),
  region: optional(100),
  postalCode: optional(20),
  countryCode: z.string().regex(/^[A-Z]{2}$/, 'ISO 3166-1 alpha-2 country code'),
  timezone: z
    .string()
    .refine((v) => timeZones.has(v), 'Unknown IANA time zone')
    .optional()
    .describe("Defaults to the organization's time zone"),
  latitude: z.number().min(-90).max(90).nullish(),
  longitude: z.number().min(-180).max(180).nullish(),
  accessInstructions: z.string().trim().max(2000),
};

const bothOrNeitherCoordinate = (v: { latitude?: number | null; longitude?: number | null }) =>
  (v.latitude == null) === (v.longitude == null);

export const CreateLocationSchema = z
  .object({ ...LocationFields, accessInstructions: LocationFields.accessInstructions.default('') })
  .refine(bothOrNeitherCoordinate, {
    message: 'Give both latitude and longitude',
    path: ['longitude'],
  })
  .meta({ id: 'CreateServiceLocation' });

export const UpdateLocationSchema = z
  .object({
    ...LocationFields,
    status: z.enum(['active', 'inactive']),
    version: z.int().min(1),
  })
  .partial()
  .required({ version: true })
  .refine(bothOrNeitherCoordinate, {
    message: 'Give both latitude and longitude',
    path: ['longitude'],
  })
  .meta({ id: 'UpdateServiceLocation' });

export const ServiceLocationSchema = z
  .object({
    id: z.uuid(),
    customerId: z.uuid(),
    name: z.string().nullable(),
    line1: z.string(),
    line2: z.string().nullable(),
    city: z.string(),
    region: z.string().nullable(),
    postalCode: z.string().nullable(),
    countryCode: z.string(),
    timezone: z.string(),
    latitude: z.number().nullable(),
    longitude: z.number().nullable(),
    accessInstructions: z.string(),
    status: z.enum(['active', 'inactive']),
    version: z.int(),
  })
  .meta({ id: 'ServiceLocation' });

// ---- Contacts --------------------------------------------------------------------------------

const ContactFields = {
  name: z.string().trim().min(1, 'Enter a name').max(200),
  jobTitle: optional(100),
  email: optionalEmail,
  phone: optionalPhone,
  isPrimary: z.boolean(),
};

export const CreateContactSchema = z
  .object({ ...ContactFields, isPrimary: ContactFields.isPrimary.default(false) })
  .meta({ id: 'CreateCustomerContact' });
export const UpdateContactSchema = z
  .object(ContactFields)
  .partial()
  .meta({ id: 'UpdateCustomerContact' });

export const CustomerContactSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    jobTitle: z.string().nullable(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    isPrimary: z.boolean(),
  })
  .meta({ id: 'CustomerContact' });

// ---- Customers -------------------------------------------------------------------------------

const CustomerFields = {
  customerType: z.enum(['individual', 'business']),
  firstName: optional(100),
  lastName: optional(100),
  companyName: optional(200),
  email: optionalEmail,
  phone: optionalPhone,
  tags: Tags,
  internalNotes: z.string().trim().max(10000),
  /** Consent to visit reminders and other service emails (NOT-002). Quotes and invoices still send. */
  serviceEmails: z.boolean(),
};

type NameFields = {
  customerType?: 'individual' | 'business';
  firstName?: string | null;
  lastName?: string | null;
  companyName?: string | null;
};
const namesPresent = (v: NameFields) =>
  v.customerType === 'business' ? Boolean(v.companyName) : Boolean(v.firstName || v.lastName);

export const DuplicateOverrideSchema = z.object({
  reason: z.string().trim().min(3, 'Say why this is a different customer').max(500),
});

export const CreateCustomerSchema = z
  .object({
    ...CustomerFields,
    tags: Tags.default([]),
    internalNotes: CustomerFields.internalNotes.default(''),
    serviceEmails: CustomerFields.serviceEmails.default(true),
    /**
     * ORG-005: the branch that serves the customer; their requests, quotes, jobs and invoices
     * stay in it. Defaults to the caller's first branch (the default branch when unscoped).
     */
    branchId: z.uuid().optional(),
    /** Optional first service location, created in the same transaction. */
    location: CreateLocationSchema.optional(),
    /** Required to create a record that matches an existing customer's email or phone. */
    duplicateOverride: DuplicateOverrideSchema.optional(),
    /** CRM-006: custom field values by field id; required fields must be filled in. */
    customFields: CustomFieldInputSchema.default({}),
  })
  .refine(namesPresent, {
    message: 'Enter a company name for a business, or a first or last name for a person',
    path: ['companyName'],
  })
  .meta({ id: 'CreateCustomer' });

export const UpdateCustomerSchema = z
  .object({ ...CustomerFields, version: z.int().min(1) })
  .partial()
  .required({ version: true })
  .extend({
    duplicateOverride: DuplicateOverrideSchema.optional(),
    /** CRM-006: only the fields sent change; `null` clears one. */
    customFields: CustomFieldInputSchema.optional(),
  })
  .meta({ id: 'UpdateCustomer' });

export const CustomerSummarySchema = z
  .object({
    id: z.uuid(),
    customerType: z.enum(['individual', 'business']),
    displayName: z.string(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    tags: z.array(z.string()),
    status: z.enum(['active', 'archived']),
    primaryCity: z.string().nullable(),
    createdAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'CustomerSummary' });

/** CRM-005: how service-email consent was last set. */
export const SERVICE_EMAIL_SOURCES = ['staff', 'import', 'customer_link', 'request_form'] as const;

/** The customer's own email-preferences page; the token comes from a link in a service email. */
export const PublicEmailPreferencesLookupSchema = z
  .object({ token: z.string().min(20).max(200) })
  .meta({ id: 'PublicEmailPreferencesLookup' });

export const PublicEmailPreferencesSchema = z
  .object({
    organizationName: z.string(),
    serviceEmails: z.boolean(),
  })
  .meta({ id: 'PublicEmailPreferences' });

export const UpdatePublicEmailPreferencesSchema = PublicEmailPreferencesLookupSchema.extend({
  serviceEmails: z.boolean(),
}).meta({ id: 'UpdatePublicEmailPreferences' });

export const CustomerSchema = z
  .object({
    id: z.uuid(),
    customerType: z.enum(['individual', 'business']),
    displayName: z.string(),
    firstName: z.string().nullable(),
    lastName: z.string().nullable(),
    companyName: z.string().nullable(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    tags: z.array(z.string()),
    internalNotes: z.string(),
    serviceEmails: z.boolean(),
    branch: z.object({ id: z.uuid(), name: z.string() }),
    /** CRM-005: who last set service emails and when; null while it is the creation default. */
    serviceEmailsChange: z
      .object({
        source: z.enum(SERVICE_EMAIL_SOURCES),
        at: z.iso.datetime({ offset: true }),
        by: z.object({ id: z.uuid(), name: z.string() }).nullable(),
      })
      .nullable(),
    /** CRM-006: stored values by field id, including those of archived fields. */
    customFields: CustomFieldValuesSchema,
    status: z.enum(['active', 'archived']),
    archivedAt: z.iso.datetime({ offset: true }).nullable(),
    version: z.int(),
    createdAt: z.iso.datetime({ offset: true }),
    updatedAt: z.iso.datetime({ offset: true }),
    contacts: z.array(CustomerContactSchema),
    locations: z.array(ServiceLocationSchema),
  })
  .meta({ id: 'Customer' });

export const CustomerListQuerySchema = z.object({
  q: z.string().trim().max(100).optional().describe('Matches name, email or phone'),
  status: z.enum(['active', 'archived', 'all']).default('active'),
  type: z.enum(['individual', 'business']).optional(),
  tag: z.string().trim().toLowerCase().max(40).optional(),
  sort: z.enum(['name', '-name', 'created', '-created']).default('name'),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(500).optional().describe('The `nextCursor` of the previous page'),
});

export const DuplicateQuerySchema = z.object({
  email: z.string().trim().max(254).optional(),
  phone: z.string().trim().max(40).optional(),
  excludeId: z.uuid().optional(),
});

export const TimelineEntrySchema = z
  .object({
    id: z.uuid(),
    /** A staff note, a recorded action, or an email sent to the customer (CRM-003). */
    kind: z.enum(['note', 'event', 'message']),
    occurredAt: z.iso.datetime({ offset: true }),
    actor: z.object({ userId: z.uuid().nullable(), name: z.string().nullable() }),
    /** Note text, the audit action for events, or the email template for messages. */
    body: z.string(),
    /** The record an event or message is about, so the timeline can link to it. */
    entity: z.object({ type: z.string(), id: z.uuid() }).nullable(),
    /** For messages: delivery `status`, `recipientEmail` and any `suppressReason`. */
    metadata: z.record(z.string(), z.unknown()),
  })
  .meta({ id: 'TimelineEntry' });

export const CreateNoteSchema = z
  .object({ body: z.string().trim().min(1, 'Write a note').max(10000) })
  .meta({ id: 'CreateCustomerNote' });

// ---- Import (PRD 19.3) -------------------------------------------------------------------------

/** Column names of the CSV template, in order. Any column may be blank or missing. */
export const CUSTOMER_IMPORT_FIELDS = [
  'customerType',
  'firstName',
  'lastName',
  'companyName',
  'email',
  'phone',
  'tags',
  'internalNotes',
  'serviceEmails',
  'locationName',
  'line1',
  'line2',
  'city',
  'region',
  'postalCode',
  'countryCode',
  'accessInstructions',
] as const;
export type CustomerImportField = (typeof CUSTOMER_IMPORT_FIELDS)[number];
export const CUSTOMER_IMPORT_MAX_ROWS = 1000;

/**
 * One mapped CSV row: raw text keyed by template field. The server parses and validates each row
 * on its own, so one bad row never rejects the file.
 */
export const CustomerImportRowSchema = z
  .object(
    Object.fromEntries(
      CUSTOMER_IMPORT_FIELDS.map((f) => [f, z.string().max(10000).optional()]),
    ) as Record<CustomerImportField, z.ZodOptional<z.ZodString>>,
  )
  .meta({ id: 'CustomerImportRow' });

export const CustomerImportPreviewSchema = z
  .object({ rows: z.array(CustomerImportRowSchema).min(1).max(CUSTOMER_IMPORT_MAX_ROWS) })
  .meta({ id: 'CustomerImportPreviewRequest' });

const ImportFieldError = z.object({ field: z.string(), message: z.string() });

export const CustomerImportPreviewRowSchema = z
  .object({
    /** 1-based position of the row in the request (the CSV line minus the header). */
    row: z.int(),
    status: z.enum(['ready', 'invalid', 'duplicate']),
    displayName: z.string().nullable(),
    errors: z.array(ImportFieldError),
    /** Existing active customers with the same email or phone. */
    matches: z.array(CustomerSummarySchema),
    /** An earlier row in this file with the same email or phone. */
    duplicateOfRow: z.int().nullable(),
  })
  .meta({ id: 'CustomerImportPreviewRow' });

export const CustomerImportPreviewResultSchema = z
  .object({
    rows: z.array(CustomerImportPreviewRowSchema),
    counts: z.object({ ready: z.int(), invalid: z.int(), duplicate: z.int() }),
  })
  .meta({ id: 'CustomerImportPreview' });

export const CustomerImportSchema = z
  .object({
    rows: z.array(CustomerImportRowSchema).min(1).max(CUSTOMER_IMPORT_MAX_ROWS),
    /** Row numbers flagged as duplicates that should be created anyway. Others are skipped. */
    createDuplicates: z.array(z.int().min(1)).max(CUSTOMER_IMPORT_MAX_ROWS).default([]),
  })
  .meta({ id: 'CustomerImportRequest' });

export const CustomerImportResultSchema = z
  .object({
    importId: z.uuid(),
    created: z.array(z.object({ row: z.int(), customerId: z.uuid(), displayName: z.string() })),
    skipped: z.array(z.object({ row: z.int(), matchedCustomerIds: z.array(z.uuid()) })),
    failed: z.array(z.object({ row: z.int(), errors: z.array(ImportFieldError) })),
  })
  .meta({ id: 'CustomerImportResult' });

export type CustomerSummary = z.infer<typeof CustomerSummarySchema>;
export type Customer = z.infer<typeof CustomerSchema>;
export type PublicEmailPreferences = z.infer<typeof PublicEmailPreferencesSchema>;
export type PublicEmailPreferencesLookup = z.infer<typeof PublicEmailPreferencesLookupSchema>;
export type UpdatePublicEmailPreferencesInput = z.infer<typeof UpdatePublicEmailPreferencesSchema>;
export type CustomerContact = z.infer<typeof CustomerContactSchema>;
export type ServiceLocation = z.infer<typeof ServiceLocationSchema>;
export type TimelineEntry = z.infer<typeof TimelineEntrySchema>;
export type CreateCustomerInput = z.output<typeof CreateCustomerSchema>;
export type UpdateCustomerInput = z.output<typeof UpdateCustomerSchema>;
export type CreateLocationInput = z.output<typeof CreateLocationSchema>;
export type UpdateLocationInput = z.output<typeof UpdateLocationSchema>;
export type CreateContactInput = z.output<typeof CreateContactSchema>;
export type UpdateContactInput = z.output<typeof UpdateContactSchema>;
export type CustomerListQuery = z.output<typeof CustomerListQuerySchema>;
export type DuplicateQuery = z.output<typeof DuplicateQuerySchema>;
export type CustomerImportRow = z.output<typeof CustomerImportRowSchema>;
export type CustomerImportPreviewInput = z.output<typeof CustomerImportPreviewSchema>;
export type CustomerImportPreviewRow = z.infer<typeof CustomerImportPreviewRowSchema>;
export type CustomerImportPreviewResult = z.infer<typeof CustomerImportPreviewResultSchema>;
export type CustomerImportInput = z.output<typeof CustomerImportSchema>;
export type CustomerImportResult = z.infer<typeof CustomerImportResultSchema>;

const customerParams = z.object({ customerId: Uuid });
const read = { kind: 'organization', permission: 'customer.read' } as const;
/** Technicians hold `customer.read_assigned`: customers of jobs they are assigned to. */
const readOne = {
  kind: 'organization',
  anyPermission: ['customer.read', 'customer.read_assigned'],
} as const;
const update = { kind: 'organization', permission: 'customer.update' } as const;

export const customerRoutes = {
  publicEmailPreferences: defineRoute({
    operationId: 'viewPublicEmailPreferences',
    method: 'post',
    path: '/public/email-preferences/view',
    summary:
      'Whether the customer behind a preferences link gets service emails (CRM-005); the token is sent in the body',
    tags: ['Public'],
    access: { kind: 'public' },
    request: { body: PublicEmailPreferencesLookupSchema },
    responses: { 200: PublicEmailPreferencesSchema },
    errors: [404],
  }),
  updatePublicEmailPreferences: defineRoute({
    operationId: 'updatePublicEmailPreferences',
    method: 'post',
    path: '/public/email-preferences',
    summary:
      'The customer turns service emails off or back on from the link in one (CRM-005); recorded with source and time',
    tags: ['Public'],
    access: { kind: 'public' },
    request: { body: UpdatePublicEmailPreferencesSchema },
    responses: { 200: PublicEmailPreferencesSchema },
    errors: [404],
  }),
  list: defineRoute({
    operationId: 'listCustomers',
    method: 'get',
    path: '/customers',
    summary: 'Search, filter, sort and page through customers (CRM-004)',
    tags: ['Customers'],
    access: read,
    request: { query: CustomerListQuerySchema },
    responses: {
      200: z.object({ data: z.array(CustomerSummarySchema), nextCursor: z.string().nullable() }),
    },
  }),
  export: defineRoute({
    operationId: 'exportCustomers',
    method: 'get',
    path: '/customers/export',
    summary: 'CSV of every customer matching the list filters; audited (CRM-004)',
    tags: ['Customers'],
    // Also requires customer.read, checked in the handler.
    access: { kind: 'organization', permission: 'data.export' },
    request: { query: CustomerListQuerySchema.omit({ limit: true, cursor: true }) },
    produces: 'text/csv',
    responses: { 200: z.string() },
  }),
  duplicates: defineRoute({
    operationId: 'findDuplicateCustomers',
    method: 'get',
    path: '/customers/duplicates',
    summary: 'Active customers with the same email or phone, for a live warning (CRM-001)',
    tags: ['Customers'],
    access: read,
    request: { query: DuplicateQuerySchema },
    responses: { 200: z.object({ data: z.array(CustomerSummarySchema) }) },
  }),
  importPreview: defineRoute({
    operationId: 'previewCustomerImport',
    method: 'post',
    path: '/customers/import/preview',
    summary: 'Validate mapped CSV rows and flag duplicates without writing anything',
    tags: ['Customers'],
    access: { kind: 'organization', permission: 'customer.create' },
    request: { body: CustomerImportPreviewSchema },
    responses: { 200: CustomerImportPreviewResultSchema },
  }),
  import: defineRoute({
    operationId: 'importCustomers',
    method: 'post',
    path: '/customers/import',
    summary: 'Create customers from mapped CSV rows; each row succeeds or fails on its own',
    tags: ['Customers'],
    access: { kind: 'organization', permission: 'customer.create' },
    request: { body: CustomerImportSchema },
    responses: { 200: CustomerImportResultSchema },
  }),
  create: defineRoute({
    operationId: 'createCustomer',
    method: 'post',
    path: '/customers',
    summary: 'Create a customer; 409 `possible_duplicate` lists matches unless overridden',
    tags: ['Customers'],
    access: { kind: 'organization', permission: 'customer.create' },
    request: { body: CreateCustomerSchema },
    responses: { 201: CustomerSchema },
    errors: [409],
  }),
  get: defineRoute({
    operationId: 'getCustomer',
    method: 'get',
    path: '/customers/{customerId}',
    summary: 'A customer with contacts and service locations',
    tags: ['Customers'],
    access: readOne,
    request: { params: customerParams },
    responses: { 200: CustomerSchema },
    errors: [404],
  }),
  update: defineRoute({
    operationId: 'updateCustomer',
    method: 'patch',
    path: '/customers/{customerId}',
    summary: 'Edit a customer; 409 on a stale `version` or a new duplicate',
    tags: ['Customers'],
    access: update,
    request: { params: customerParams, body: UpdateCustomerSchema },
    responses: { 200: CustomerSchema },
    errors: [404, 409],
  }),
  archive: defineRoute({
    operationId: 'archiveCustomer',
    method: 'post',
    path: '/customers/{customerId}/archive',
    summary: 'Archive a customer; history is kept',
    tags: ['Customers'],
    access: { kind: 'organization', permission: 'customer.archive' },
    request: { params: customerParams },
    responses: { 200: CustomerSchema },
    errors: [404],
  }),
  restore: defineRoute({
    operationId: 'restoreCustomer',
    method: 'post',
    path: '/customers/{customerId}/restore',
    summary: 'Restore an archived customer',
    tags: ['Customers'],
    access: { kind: 'organization', permission: 'customer.archive' },
    request: { params: customerParams },
    responses: { 200: CustomerSchema },
    errors: [404],
  }),
  timeline: defineRoute({
    operationId: 'getCustomerTimeline',
    method: 'get',
    path: '/customers/{customerId}/timeline',
    summary: 'Notes and recorded activity for a customer, newest first (CRM-003)',
    tags: ['Customers'],
    access: read,
    request: { params: customerParams },
    responses: { 200: z.object({ data: z.array(TimelineEntrySchema) }) },
    errors: [404],
  }),
  addNote: defineRoute({
    operationId: 'addCustomerNote',
    method: 'post',
    path: '/customers/{customerId}/notes',
    summary: 'Add an internal note to the customer timeline',
    tags: ['Customers'],
    access: { kind: 'organization', permission: 'customer.note.create' },
    request: { params: customerParams, body: CreateNoteSchema },
    responses: { 201: TimelineEntrySchema },
    errors: [404],
  }),
  addContact: defineRoute({
    operationId: 'addCustomerContact',
    method: 'post',
    path: '/customers/{customerId}/contacts',
    summary: 'Add a contact person (CRM-002)',
    tags: ['Customers'],
    access: update,
    request: { params: customerParams, body: CreateContactSchema },
    responses: { 201: CustomerContactSchema },
    errors: [404],
  }),
  updateContact: defineRoute({
    operationId: 'updateCustomerContact',
    method: 'patch',
    path: '/customers/{customerId}/contacts/{contactId}',
    summary: 'Edit a contact; making one primary demotes the previous primary',
    tags: ['Customers'],
    access: update,
    request: {
      params: z.object({ customerId: Uuid, contactId: Uuid }),
      body: UpdateContactSchema,
    },
    responses: { 200: CustomerContactSchema },
    errors: [404],
  }),
  removeContact: defineRoute({
    operationId: 'removeCustomerContact',
    method: 'delete',
    path: '/customers/{customerId}/contacts/{contactId}',
    summary: 'Remove a contact',
    tags: ['Customers'],
    access: update,
    request: { params: z.object({ customerId: Uuid, contactId: Uuid }) },
    responses: { 204: null },
    errors: [404],
  }),
  addLocation: defineRoute({
    operationId: 'addServiceLocation',
    method: 'post',
    path: '/customers/{customerId}/locations',
    summary: 'Add a service location (CRM-002)',
    tags: ['Locations'],
    access: update,
    request: { params: customerParams, body: CreateLocationSchema },
    responses: { 201: ServiceLocationSchema },
    errors: [404],
  }),
  getLocation: defineRoute({
    operationId: 'getServiceLocation',
    method: 'get',
    path: '/locations/{locationId}',
    summary: 'A service location',
    tags: ['Locations'],
    access: readOne,
    request: { params: z.object({ locationId: Uuid }) },
    responses: { 200: ServiceLocationSchema },
    errors: [404],
  }),
  updateLocation: defineRoute({
    operationId: 'updateServiceLocation',
    method: 'patch',
    path: '/locations/{locationId}',
    summary: 'Edit or deactivate a service location; 409 on a stale `version`',
    tags: ['Locations'],
    access: update,
    request: { params: z.object({ locationId: Uuid }), body: UpdateLocationSchema },
    responses: { 200: ServiceLocationSchema },
    errors: [404, 409],
  }),
} as const;
