import { z } from 'zod';
import { defineRoute } from './route.js';
import { BusinessHoursSchema } from './settings.js';

const timeZones = new Set(Intl.supportedValuesOf('timeZone'));
const TimeZone = z.string().refine((v) => timeZones.has(v), 'Unknown IANA time zone');
const Part = (max: number) => z.string().trim().max(max).nullable();

/**
 * Branches (ORG-005). Every organization has a default branch; more can be added with their own
 * address, time zone and working week. Members can be scoped to branches: they then see only
 * the customers, requests, quotes, jobs and invoices of those branches.
 */
const BranchFields = {
  name: z.string().trim().min(1, 'Enter a name').max(120),
  timezone: TimeZone,
  line1: Part(200),
  line2: Part(200),
  city: Part(100),
  region: Part(100),
  postalCode: Part(20),
  countryCode: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{2}$/, 'Use a two-letter country code')
    .transform((v) => v.toUpperCase())
    .nullable(),
  /** Null: the organization's business hours. */
  workingHours: BusinessHoursSchema.nullable(),
};

export const CreateBranchSchema = z
  .object({
    ...BranchFields,
    line1: BranchFields.line1.default(null),
    line2: BranchFields.line2.default(null),
    city: BranchFields.city.default(null),
    region: BranchFields.region.default(null),
    postalCode: BranchFields.postalCode.default(null),
    countryCode: BranchFields.countryCode.default(null),
    workingHours: BranchFields.workingHours.default(null),
  })
  .meta({ id: 'CreateBranch' });

export const UpdateBranchSchema = z
  .object({ ...BranchFields, status: z.enum(['active', 'archived']) })
  .partial()
  .extend({ version: z.int().min(1) })
  .meta({ id: 'UpdateBranch' });

export const BranchSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    timezone: z.string(),
    isDefault: z.boolean(),
    line1: z.string().nullable(),
    line2: z.string().nullable(),
    city: z.string().nullable(),
    region: z.string().nullable(),
    postalCode: z.string().nullable(),
    countryCode: z.string().nullable(),
    workingHours: BusinessHoursSchema.nullable(),
    status: z.enum(['active', 'archived']),
    /** Active members scoped to this branch (members with every branch are not counted). */
    scopedMembers: z.int(),
    version: z.int(),
  })
  .meta({ id: 'Branch' });

export type CreateBranchInput = z.output<typeof CreateBranchSchema>;
export type UpdateBranchInput = z.output<typeof UpdateBranchSchema>;
export type Branch = z.infer<typeof BranchSchema>;

const manage = { kind: 'organization', permission: 'organization.settings.manage' } as const;
const params = z.object({ branchId: z.uuid() });

export const branchRoutes = {
  list: defineRoute({
    operationId: 'listBranches',
    method: 'get',
    path: '/branches',
    summary:
      'Branches the caller can work in, default first (ORG-005); a branch-scoped member sees only their branches',
    tags: ['Organization'],
    access: { kind: 'organization' },
    request: {
      query: z.object({ status: z.enum(['active', 'archived', 'all']).default('active') }),
    },
    responses: { 200: z.object({ data: z.array(BranchSchema) }) },
  }),
  create: defineRoute({
    operationId: 'createBranch',
    method: 'post',
    path: '/branches',
    summary: 'Add a branch; 409 if the name is taken',
    tags: ['Organization'],
    access: manage,
    request: { body: CreateBranchSchema },
    responses: { 201: BranchSchema },
    errors: [409],
  }),
  update: defineRoute({
    operationId: 'updateBranch',
    method: 'patch',
    path: '/branches/{branchId}',
    summary:
      'Edit or archive a branch; the default branch cannot be archived, nor a branch some member is limited to alone',
    tags: ['Organization'],
    access: manage,
    request: { params, body: UpdateBranchSchema },
    responses: { 200: BranchSchema },
    errors: [404, 409],
  }),
} as const;
