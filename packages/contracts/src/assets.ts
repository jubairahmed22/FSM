import { z } from 'zod';
import { ASSET_EVENT_TYPES, ASSET_STATUSES, JOB_STATUSES } from '@fsm/domain';
import { defineRoute } from './route.js';

const IsoDate = z.iso.date();
const Instant = z.iso.datetime({ offset: true });
const Ref = z.object({ id: z.uuid(), name: z.string() });
const text = (max: number) => z.string().trim().max(max);

/** JOB-008: equipment serviced at a customer's location. */
const EditableFields = {
  name: z.string().trim().min(1, 'Name the equipment').max(200),
  category: text(100),
  manufacturer: text(100),
  model: text(100),
  serialNumber: text(100),
  installedOn: IsoDate.nullable(),
  warrantyExpiresOn: IsoDate.nullable(),
  notes: text(5000),
};

export const CreateAssetSchema = z
  .object({
    serviceLocationId: z.uuid(),
    name: EditableFields.name,
    category: EditableFields.category.default(''),
    manufacturer: EditableFields.manufacturer.default(''),
    model: EditableFields.model.default(''),
    serialNumber: EditableFields.serialNumber.default(''),
    installedOn: EditableFields.installedOn.default(null),
    warrantyExpiresOn: EditableFields.warrantyExpiresOn.default(null),
    notes: EditableFields.notes.default(''),
  })
  .meta({ id: 'CreateAsset' });

export const UpdateAssetSchema = z
  .object({ ...EditableFields, status: z.enum(ASSET_STATUSES) })
  .partial()
  .extend({ version: z.int().min(1) })
  .meta({ id: 'UpdateAsset' });

export const AssetSchema = z
  .object({
    id: z.uuid(),
    customer: Ref,
    serviceLocation: z.object({ id: z.uuid(), label: z.string() }),
    ...EditableFields,
    /** On the organization's calendar; `expiring` within 30 days of the end. */
    warranty: z.enum(['unknown', 'active', 'expiring', 'expired']),
    status: z.enum(ASSET_STATUSES),
    /** The latest job or event date, if any. */
    lastServicedOn: IsoDate.nullable(),
    createdBy: Ref.nullable(),
    createdAt: Instant,
    updatedAt: Instant,
    version: z.int(),
  })
  .meta({ id: 'Asset' });

export const AssetHistoryEntrySchema = z
  .discriminatedUnion('kind', [
    z.object({
      kind: z.literal('job'),
      /** The job's first visit day, or the day it was linked. */
      on: IsoDate,
      job: z.object({
        id: z.uuid(),
        number: z.string(),
        title: z.string(),
        status: z.enum(JOB_STATUSES),
      }),
    }),
    z.object({
      kind: z.literal('event'),
      on: IsoDate,
      id: z.uuid(),
      type: z.enum(ASSET_EVENT_TYPES),
      description: z.string(),
      job: z.object({ id: z.uuid(), number: z.string() }).nullable(),
      recordedBy: Ref.nullable(),
      recordedAt: Instant,
    }),
  ])
  .meta({ id: 'AssetHistoryEntry' });

export const AssetDetailSchema = AssetSchema.extend({
  /** Newest first: jobs that worked on it and recorded events. */
  history: z.array(AssetHistoryEntrySchema),
}).meta({ id: 'AssetDetail' });

export const RecordAssetEventSchema = z
  .object({
    type: z.enum(ASSET_EVENT_TYPES),
    occurredOn: IsoDate,
    description: z.string().trim().min(1, 'Describe what was done').max(2000),
    /** A job this happened on; it must be linked to the asset. */
    jobId: z.uuid().nullable().default(null),
  })
  .meta({ id: 'RecordAssetEvent' });

export const AssetListQuerySchema = z.object({
  customerId: z.uuid().optional(),
  serviceLocationId: z.uuid().optional(),
  jobId: z.uuid().optional().describe('Equipment linked to this job'),
  status: z.enum([...ASSET_STATUSES, 'all']).default('active'),
  q: z.string().trim().max(100).optional().describe('Matches name, model or serial number'),
});

export const SetJobAssetsSchema = z
  .object({ assetIds: z.array(z.uuid()).max(50, 'A job can list up to 50 items of equipment') })
  .meta({ id: 'SetJobAssets' });

export type Asset = z.infer<typeof AssetSchema>;
export type AssetDetail = z.infer<typeof AssetDetailSchema>;
export type AssetHistoryEntry = z.infer<typeof AssetHistoryEntrySchema>;
export type CreateAssetInput = z.output<typeof CreateAssetSchema>;
export type UpdateAssetInput = z.output<typeof UpdateAssetSchema>;
export type RecordAssetEventInput = z.output<typeof RecordAssetEventSchema>;
export type AssetListQuery = z.output<typeof AssetListQuerySchema>;
export type SetJobAssetsInput = z.output<typeof SetJobAssetsSchema>;

const read = { kind: 'organization', permission: 'customer.read' } as const;
const write = { kind: 'organization', permission: 'customer.update' } as const;
const params = z.object({ assetId: z.uuid() });
const list = z.object({ data: z.array(AssetSchema) });

export const assetRoutes = {
  list: defineRoute({
    operationId: 'listAssets',
    method: 'get',
    path: '/assets',
    summary: 'Equipment at customer locations, by customer, location or job (JOB-008)',
    tags: ['Assets'],
    access: read,
    request: { query: AssetListQuerySchema },
    responses: { 200: list },
  }),
  create: defineRoute({
    operationId: 'createAsset',
    method: 'post',
    path: '/assets',
    summary: 'Add equipment at a service location (JOB-008)',
    tags: ['Assets'],
    access: write,
    request: { body: CreateAssetSchema },
    responses: { 201: AssetDetailSchema },
    errors: [404],
  }),
  get: defineRoute({
    operationId: 'getAsset',
    method: 'get',
    path: '/assets/{assetId}',
    summary: 'Equipment with its warranty and service history (JOB-008)',
    tags: ['Assets'],
    access: read,
    request: { params },
    responses: { 200: AssetDetailSchema },
    errors: [404],
  }),
  update: defineRoute({
    operationId: 'updateAsset',
    method: 'patch',
    path: '/assets/{assetId}',
    summary: 'Edit, archive or restore equipment (JOB-008)',
    tags: ['Assets'],
    access: write,
    request: { params, body: UpdateAssetSchema },
    responses: { 200: AssetDetailSchema },
    errors: [404, 409],
  }),
  recordEvent: defineRoute({
    operationId: 'recordAssetEvent',
    method: 'post',
    path: '/assets/{assetId}/events',
    summary:
      'Record maintenance, a repair, an inspection or a note; events cannot be edited (JOB-008)',
    tags: ['Assets'],
    access: write,
    request: { params, body: RecordAssetEventSchema },
    responses: { 201: AssetDetailSchema },
    errors: [404, 409],
  }),
  setJobAssets: defineRoute({
    operationId: 'setJobAssets',
    method: 'put',
    path: '/jobs/{jobId}/assets',
    summary: 'The equipment a job works on; each must be at the job location (JOB-008)',
    tags: ['Assets'],
    access: { kind: 'organization', permission: 'job.update' },
    request: { params: z.object({ jobId: z.uuid() }), body: SetJobAssetsSchema },
    responses: { 200: list },
    errors: [404, 409],
  }),
};
