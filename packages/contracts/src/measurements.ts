import { z } from 'zod';
import {
  MEASUREMENT_MAX_VALUE,
  MEASUREMENT_METHODS,
  MEASUREMENT_UNITS,
  measurementNeedsDevice,
} from '@fsm/domain';
import { defineRoute } from './route.js';

/**
 * Project measurements (VIS-028). The web app cannot reach LiDAR, so a measurement is entered by
 * hand or copied from a scanning app, always with its method, the device for sensor methods, and
 * optionally the uploaded scan or drawing it came from. Not certified survey data.
 */
const Instant = z.iso.datetime({ offset: true });
const Person = z.object({ id: z.uuid(), name: z.string() });

export const MeasurementSchema = z
  .object({
    id: z.uuid(),
    projectId: z.uuid(),
    label: z.string(),
    value: z.number(),
    unit: z.enum(MEASUREMENT_UNITS),
    method: z.enum(MEASUREMENT_METHODS),
    device: z.string().nullable(),
    note: z.string().nullable(),
    /** The project file (scan export, drawing, photo) the value was taken from. */
    source: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    createdBy: Person,
    createdAt: Instant,
    updatedBy: Person.nullable(),
    updatedAt: Instant,
    archived: z.boolean(),
    /** Always false: these are field measurements, not certified survey data. */
    certifiedSurvey: z.literal(false),
    version: z.int(),
  })
  .meta({ id: 'Measurement' });

const optionalText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `Keep the ${label} under ${max} characters`)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional()
    .transform((v) => v ?? null);

const measurementFields = {
  label: z.string().trim().min(1, 'Say what was measured').max(120, 'Keep it under 120 characters'),
  value: z
    .number('Enter a number')
    .positive('Enter a value above zero')
    .max(MEASUREMENT_MAX_VALUE, 'That value is too large'),
  unit: z.enum(MEASUREMENT_UNITS),
  method: z.enum(MEASUREMENT_METHODS),
  device: optionalText(100, 'device name'),
  note: optionalText(1000, 'note'),
  sourceMediaId: z
    .uuid()
    .nullable()
    .optional()
    .transform((v) => v ?? null),
};

const needsDevice = (v: { method: (typeof MEASUREMENT_METHODS)[number]; device: string | null }) =>
  !measurementNeedsDevice(v.method) || v.device !== null;
const deviceIssue = {
  message: 'Name the device that took this measurement',
  path: ['device'],
};

export const CreateMeasurementSchema = z
  .object(measurementFields)
  .refine(needsDevice, deviceIssue)
  .meta({ id: 'CreateMeasurement' });

export const UpdateMeasurementSchema = z
  .object({ ...measurementFields, version: z.int().min(1) })
  .refine(needsDevice, deviceIssue)
  .meta({ id: 'UpdateMeasurement' });

export const ArchiveMeasurementSchema = z
  .object({ archived: z.boolean(), version: z.int().min(1) })
  .meta({ id: 'ArchiveMeasurement' });

export const MeasurementListQuerySchema = z.object({
  state: z.enum(['active', 'archived', 'all']).default('active'),
});

export type Measurement = z.infer<typeof MeasurementSchema>;
export type CreateMeasurementInput = z.output<typeof CreateMeasurementSchema>;
export type UpdateMeasurementInput = z.output<typeof UpdateMeasurementSchema>;
export type ArchiveMeasurementInput = z.output<typeof ArchiveMeasurementSchema>;
export type MeasurementListQuery = z.output<typeof MeasurementListQuerySchema>;

const read = {
  kind: 'organization',
  anyPermission: ['project.read', 'project.read_assigned'],
} as const;
const record = { kind: 'organization', permission: 'media.upload' } as const;
const projectParams = z.object({ projectId: z.uuid() });
const measurementParams = z.object({ measurementId: z.uuid() });

export const measurementRoutes = {
  list: defineRoute({
    operationId: 'listMeasurements',
    method: 'get',
    path: '/projects/{projectId}/measurements',
    summary: 'Measurements recorded on a project, each with its method and device (VIS-028)',
    tags: ['Projects'],
    access: read,
    request: { params: projectParams, query: MeasurementListQuerySchema },
    responses: { 200: z.object({ data: z.array(MeasurementSchema) }) },
    errors: [404],
  }),
  create: defineRoute({
    operationId: 'createMeasurement',
    method: 'post',
    path: '/projects/{projectId}/measurements',
    summary: 'Record a measurement taken by hand or copied from a scanning app',
    tags: ['Projects'],
    access: record,
    request: { params: projectParams, body: CreateMeasurementSchema },
    responses: { 201: MeasurementSchema },
    errors: [404, 409],
  }),
  update: defineRoute({
    operationId: 'updateMeasurement',
    method: 'patch',
    path: '/measurements/{measurementId}',
    summary: 'Correct a measurement; the person who recorded it or a media manager',
    tags: ['Projects'],
    access: record,
    request: { params: measurementParams, body: UpdateMeasurementSchema },
    responses: { 200: MeasurementSchema },
    errors: [404, 409],
  }),
  archive: defineRoute({
    operationId: 'archiveMeasurement',
    method: 'post',
    path: '/measurements/{measurementId}/archive',
    summary: 'Archive or restore a measurement; measurements are never deleted',
    tags: ['Projects'],
    access: record,
    request: { params: measurementParams, body: ArchiveMeasurementSchema },
    responses: { 200: MeasurementSchema },
    errors: [404, 409],
  }),
};
