import { z } from 'zod';
import { TEXT_SCAN_FIELDS, TEXT_SCAN_MAX_LENGTH, TEXT_SCAN_STATUSES } from '@fsm/domain';
import { defineRoute } from './route.js';
import { AssetDetailSchema } from './assets.js';

/**
 * Text scanning of photos (VIS-008, PRD v1.1 C.5.5). The worker reads text from a photo; people
 * correct it; a model or serial number reaches an equipment record only when someone confirms
 * the value. Scanned text is matched by media search.
 */
const Instant = z.iso.datetime({ offset: true });

export const TextScanSchema = z
  .object({
    mediaId: z.uuid(),
    status: z.enum(TEXT_SCAN_STATUSES),
    /** The current text, as corrected by people; null until the first reading is done. */
    text: z.string().nullable(),
    /** True when someone changed the text from what was read. */
    edited: z.boolean(),
    /** The engine's mean word confidence, 0–100. */
    confidence: z.int().nullable(),
    /** Model and serial number values the current text appears to name. */
    candidates: z.array(z.object({ field: z.enum(TEXT_SCAN_FIELDS), value: z.string() })),
    failureReason: z.string().nullable(),
    requestedBy: z.object({ id: z.uuid(), name: z.string() }),
    editedBy: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    editedAt: Instant.nullable(),
    processedAt: Instant.nullable(),
    version: z.int(),
  })
  .meta({ id: 'TextScan' });

export const UpdateTextScanSchema = z
  .object({
    text: z
      .string()
      .max(TEXT_SCAN_MAX_LENGTH, `Keep the text under ${TEXT_SCAN_MAX_LENGTH} characters`),
    version: z.int().min(1),
  })
  .meta({ id: 'UpdateTextScan' });

export const ApplyTextScanSchema = z
  .object({
    /** The equipment record to fill; it must belong to the project's customer. */
    assetId: z.uuid(),
    field: z.enum(TEXT_SCAN_FIELDS),
    value: z.string().trim().min(1, 'Enter a value').max(100, 'Keep it under 100 characters'),
    /** The equipment version the person saw, so a concurrent edit is not overwritten. */
    assetVersion: z.int().min(1),
    /** The person confirmed the value; the request is refused without it. */
    confirmed: z.literal(true, 'Confirm the value before saving it to the equipment'),
  })
  .meta({ id: 'ApplyTextScan' });

export type TextScan = z.infer<typeof TextScanSchema>;
export type UpdateTextScanInput = z.output<typeof UpdateTextScanSchema>;
export type ApplyTextScanInput = z.output<typeof ApplyTextScanSchema>;

const read = {
  kind: 'organization',
  anyPermission: ['project.read', 'project.read_assigned'],
} as const;
const upload = { kind: 'organization', permission: 'media.upload' } as const;
const mediaParams = z.object({ mediaId: z.uuid() });

export const textScanRoutes = {
  get: defineRoute({
    operationId: 'getTextScan',
    method: 'get',
    path: '/media/{mediaId}/text-scan',
    summary: 'The text read from a photo, if it has been scanned (VIS-008)',
    tags: ['Media'],
    access: read,
    request: { params: mediaParams },
    responses: { 200: z.object({ data: TextScanSchema.nullable() }) },
    errors: [404],
  }),
  request: defineRoute({
    operationId: 'scanMediaText',
    method: 'post',
    path: '/media/{mediaId}/text-scan',
    summary: 'Read the text in a photo again; the worker replaces the current reading (VIS-008)',
    tags: ['Media'],
    access: upload,
    request: { params: mediaParams },
    responses: { 202: TextScanSchema },
    errors: [404, 409],
  }),
  update: defineRoute({
    operationId: 'updateTextScan',
    method: 'patch',
    path: '/media/{mediaId}/text-scan',
    summary: 'Correct the text read from a photo (VIS-008)',
    tags: ['Media'],
    access: upload,
    request: { params: mediaParams, body: UpdateTextScanSchema },
    responses: { 200: TextScanSchema },
    errors: [404, 409],
  }),
  apply: defineRoute({
    operationId: 'applyTextScan',
    method: 'post',
    path: '/media/{mediaId}/text-scan/apply',
    summary:
      'Save a confirmed model or serial number from a photo to equipment of the project’s customer (VIS-008)',
    tags: ['Media'],
    access: { kind: 'organization', permission: 'customer.update' },
    request: { params: mediaParams, body: ApplyTextScanSchema },
    responses: { 200: AssetDetailSchema },
    errors: [404, 409],
  }),
} as const;
