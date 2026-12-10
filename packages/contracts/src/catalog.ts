import { z } from 'zod';
import { isDecimal, normalizeDecimal } from '@fsm/domain';
import { defineRoute } from './route.js';

/** A non-negative decimal string with up to 6 decimal places (C-11), e.g. "12.5". */
export const DecimalAmountSchema = z
  .string()
  .trim()
  .refine((v) => isDecimal(v) && !v.startsWith('-'), 'Enter an amount like 12.50')
  .transform(normalizeDecimal)
  .meta({ id: 'DecimalAmount' });

/** A tax percentage between 0 and 100 with up to 4 decimals, e.g. "8.875". */
export const TaxRateSchema = z
  .string()
  .trim()
  .refine(
    (v) => isDecimal(v) && !v.startsWith('-') && Number(v) <= 100 && !/\.\d{5}/.test(v),
    'Enter a percentage between 0 and 100 with up to 4 decimals',
  )
  .transform(normalizeDecimal)
  .meta({ id: 'TaxRate' });

export const CATALOG_ITEM_TYPES = ['service', 'material', 'fee', 'discount'] as const;
export const TAX_TREATMENTS = ['taxable', 'exempt'] as const;

const Name = (max: number) => z.string().trim().min(1, 'Enter a name').max(max);
const Status = z.enum(['active', 'archived']);

export const ServiceCategorySchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    description: z.string(),
    status: Status,
    itemCount: z.int(),
    version: z.int(),
    createdAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'ServiceCategory' });

export const CreateCategorySchema = z
  .object({ name: Name(120), description: z.string().trim().max(2000).default('') })
  .meta({ id: 'CreateServiceCategory' });

export const UpdateCategorySchema = z
  .object({
    name: Name(120).optional(),
    description: z.string().trim().max(2000).optional(),
    /** Archived categories stay on existing items and documents but are not offered for new ones. */
    status: Status.optional(),
    version: z.int().min(1),
  })
  .meta({ id: 'UpdateServiceCategory' });

const ItemFields = {
  categoryId: z.uuid().nullable(),
  itemType: z.enum(CATALOG_ITEM_TYPES),
  name: Name(200),
  description: z.string().trim().max(4000),
  unit: z.string().trim().min(1).max(20),
  unitPrice: DecimalAmountSchema,
  internalCost: DecimalAmountSchema.nullable(),
  taxTreatment: z.enum(TAX_TREATMENTS),
  defaultDurationMinutes: z.int().min(1).max(10080).nullable(),
};

export const CatalogItemSchema = z
  .object({
    id: z.uuid(),
    ...ItemFields,
    categoryName: z.string().nullable(),
    /** Present only for members who can manage the catalog (CAT-003). */
    internalCost: z.string().nullable().optional(),
    unitPrice: z.string(),
    status: Status,
    version: z.int(),
    createdAt: z.iso.datetime({ offset: true }),
    updatedAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'CatalogItem' });

export const CreateCatalogItemSchema = z
  .object({
    ...ItemFields,
    categoryId: ItemFields.categoryId.default(null),
    description: ItemFields.description.default(''),
    unit: ItemFields.unit.default('each'),
    internalCost: ItemFields.internalCost.default(null),
    taxTreatment: ItemFields.taxTreatment.default('taxable'),
    defaultDurationMinutes: ItemFields.defaultDurationMinutes.default(null),
  })
  .meta({ id: 'CreateCatalogItem' });

export const UpdateCatalogItemSchema = z
  .object({ ...ItemFields, status: Status })
  .partial()
  .extend({ version: z.int().min(1) })
  .meta({ id: 'UpdateCatalogItem' });

export const CatalogItemQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  categoryId: z.uuid().optional(),
  type: z.enum(CATALOG_ITEM_TYPES).optional(),
  status: z.enum(['active', 'archived', 'all']).default('active'),
});

export type ServiceCategory = z.infer<typeof ServiceCategorySchema>;
export type CatalogItem = z.infer<typeof CatalogItemSchema>;
export type CreateCategoryInput = z.output<typeof CreateCategorySchema>;
export type UpdateCategoryInput = z.output<typeof UpdateCategorySchema>;
export type CreateCatalogItemInput = z.output<typeof CreateCatalogItemSchema>;
export type UpdateCatalogItemInput = z.output<typeof UpdateCatalogItemSchema>;
export type CatalogItemQuery = z.output<typeof CatalogItemQuerySchema>;

const read = { kind: 'organization', permission: 'service.read' } as const;
const manage = { kind: 'organization', permission: 'service.manage' } as const;
const categoryParams = z.object({ categoryId: z.uuid() });
const itemParams = z.object({ itemId: z.uuid() });

export const catalogRoutes = {
  listCategories: defineRoute({
    operationId: 'listServiceCategories',
    method: 'get',
    path: '/catalog/categories',
    summary: 'Service categories with their active item counts (CAT-001)',
    tags: ['Catalog'],
    access: read,
    request: { query: z.object({ status: z.enum(['active', 'archived', 'all']).default('all') }) },
    responses: { 200: z.object({ data: z.array(ServiceCategorySchema) }) },
  }),
  createCategory: defineRoute({
    operationId: 'createServiceCategory',
    method: 'post',
    path: '/catalog/categories',
    summary: 'Create a service category; 409 if the name is taken',
    tags: ['Catalog'],
    access: manage,
    request: { body: CreateCategorySchema },
    responses: { 201: ServiceCategorySchema },
    errors: [409],
  }),
  updateCategory: defineRoute({
    operationId: 'updateServiceCategory',
    method: 'patch',
    path: '/catalog/categories/{categoryId}',
    summary: 'Rename, describe, archive or restore a category',
    tags: ['Catalog'],
    access: manage,
    request: { params: categoryParams, body: UpdateCategorySchema },
    responses: { 200: ServiceCategorySchema },
    errors: [404, 409],
  }),
  listItems: defineRoute({
    operationId: 'listCatalogItems',
    method: 'get',
    path: '/catalog/items',
    summary: 'Catalog items, by name (CAT-001); at most 1,000',
    tags: ['Catalog'],
    access: read,
    request: { query: CatalogItemQuerySchema },
    responses: { 200: z.object({ data: z.array(CatalogItemSchema) }) },
  }),
  createItem: defineRoute({
    operationId: 'createCatalogItem',
    method: 'post',
    path: '/catalog/items',
    summary: 'Create a service, material, fee or discount (CAT-002/003)',
    tags: ['Catalog'],
    access: manage,
    request: { body: CreateCatalogItemSchema },
    responses: { 201: CatalogItemSchema },
  }),
  getItem: defineRoute({
    operationId: 'getCatalogItem',
    method: 'get',
    path: '/catalog/items/{itemId}',
    summary: 'A catalog item',
    tags: ['Catalog'],
    access: read,
    request: { params: itemParams },
    responses: { 200: CatalogItemSchema },
    errors: [404],
  }),
  updateItem: defineRoute({
    operationId: 'updateCatalogItem',
    method: 'patch',
    path: '/catalog/items/{itemId}',
    summary: 'Edit, archive or restore an item; documents keep the price they were created with',
    tags: ['Catalog'],
    access: manage,
    request: { params: itemParams, body: UpdateCatalogItemSchema },
    responses: { 200: CatalogItemSchema },
    errors: [404, 409],
  }),
} as const;
