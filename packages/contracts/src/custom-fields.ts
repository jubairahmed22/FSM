import { z } from 'zod';
import { CUSTOM_FIELD_ENTITIES, CUSTOM_FIELD_TYPES } from '@fsm/domain';
import { defineRoute } from './route.js';

/**
 * CRM-006 / CFG-002 (ADR-0004): custom fields on customers and jobs. Values are sent and
 * returned keyed by the field's id; `null` clears a value.
 */
export const CustomFieldOptionSchema = z
  .object({
    key: z.string().regex(/^[a-z0-9_-]{1,40}$/),
    label: z.string().trim().min(1, 'Enter a label').max(80),
    archived: z.boolean(),
  })
  .meta({ id: 'CustomFieldOption' });

/** A new option has no key yet; the API assigns one that never changes. */
const OptionInput = z.object({
  key: CustomFieldOptionSchema.shape.key.optional(),
  label: CustomFieldOptionSchema.shape.label,
  archived: z.boolean().default(false),
});

const Fields = {
  label: z.string().trim().min(1, 'Enter a label').max(80),
  helpText: z.string().trim().max(200),
  required: z.boolean(),
  /** `field`: also shown read-only to the technician on the job's visits. */
  visibility: z.enum(['office', 'field']),
  options: z.array(OptionInput).max(50),
  position: z.int().min(0).max(1000),
};

export const CreateCustomFieldSchema = z
  .object({
    entity: z.enum(CUSTOM_FIELD_ENTITIES),
    type: z.enum(CUSTOM_FIELD_TYPES),
    ...Fields,
    helpText: Fields.helpText.default(''),
    required: Fields.required.default(false),
    visibility: Fields.visibility.default('office'),
    options: Fields.options.default([]),
    position: Fields.position.optional(),
  })
  .refine((f) => f.type !== 'select' || f.options.length > 0, {
    message: 'Add at least one option',
    path: ['options'],
  })
  .meta({ id: 'CreateCustomField' });

/** The type and entity never change. `options` replaces the list; options are archived, not removed. */
export const UpdateCustomFieldSchema = z
  .object({ ...Fields, status: z.enum(['active', 'archived']) })
  .partial()
  .extend({ version: z.int().min(1) })
  .meta({ id: 'UpdateCustomField' });

export const CustomFieldSchema = z
  .object({
    id: z.uuid(),
    entity: z.enum(CUSTOM_FIELD_ENTITIES),
    type: z.enum(CUSTOM_FIELD_TYPES),
    label: z.string(),
    helpText: z.string(),
    required: z.boolean(),
    visibility: z.enum(['office', 'field']),
    options: z.array(CustomFieldOptionSchema),
    position: z.int(),
    status: z.enum(['active', 'archived']),
    version: z.int(),
    updatedAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'CustomField' });

/** Stored values: text, numbers (decimal strings), dates (ISO), option keys, or yes/no. */
export const CustomFieldValuesSchema = z
  .record(z.uuid(), z.union([z.string(), z.boolean()]))
  .meta({ id: 'CustomFieldValues' });

/** Values to write: fields not sent keep their value; `null` clears one. */
export const CustomFieldInputSchema = z
  .record(z.uuid(), z.union([z.string().max(5000), z.number(), z.boolean(), z.null()]))
  .refine((r) => Object.keys(r).length <= 100, 'Too many fields')
  .meta({ id: 'CustomFieldInput' });

/** A field shown read-only, already formatted (the technician's visit view). */
export const CustomFieldDisplaySchema = z
  .object({ id: z.uuid(), label: z.string(), value: z.string() })
  .meta({ id: 'CustomFieldDisplay' });

export type CreateCustomFieldInput = z.output<typeof CreateCustomFieldSchema>;
export type UpdateCustomFieldInput = z.output<typeof UpdateCustomFieldSchema>;
export type CustomField = z.infer<typeof CustomFieldSchema>;
export type CustomFieldValues = z.infer<typeof CustomFieldValuesSchema>;
export type CustomFieldInput = z.infer<typeof CustomFieldInputSchema>;
export type CustomFieldDisplay = z.infer<typeof CustomFieldDisplaySchema>;

const manage = { kind: 'organization', permission: 'organization.settings.manage' } as const;
const params = z.object({ fieldId: z.uuid() });

export const customFieldRoutes = {
  list: defineRoute({
    operationId: 'listCustomFields',
    method: 'get',
    path: '/custom-fields',
    summary: 'Custom field definitions, in order (CRM-006)',
    tags: ['Settings'],
    // Every member reads them: the customer and job screens render the fields.
    access: { kind: 'organization' },
    request: {
      query: z.object({
        entity: z.enum(CUSTOM_FIELD_ENTITIES).optional(),
        status: z.enum(['active', 'archived', 'all']).default('active'),
      }),
    },
    responses: { 200: z.object({ data: z.array(CustomFieldSchema) }) },
  }),
  create: defineRoute({
    operationId: 'createCustomField',
    method: 'post',
    path: '/custom-fields',
    summary: 'Add a custom field to customers or jobs (CFG-002)',
    tags: ['Settings'],
    access: manage,
    request: { body: CreateCustomFieldSchema },
    responses: { 201: CustomFieldSchema },
    errors: [409],
  }),
  update: defineRoute({
    operationId: 'updateCustomField',
    method: 'patch',
    path: '/custom-fields/{fieldId}',
    summary:
      'Change a custom field’s label, options, requiredness or visibility, or archive it; stored values are kept',
    tags: ['Settings'],
    access: manage,
    request: { params, body: UpdateCustomFieldSchema },
    responses: { 200: CustomFieldSchema },
    errors: [404, 409],
  }),
} as const;
