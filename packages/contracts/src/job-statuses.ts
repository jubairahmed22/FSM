import { z } from 'zod';
import { CUSTOM_STATUS_NAME_MAX, JOB_STATUSES } from '@fsm/domain';
import { defineRoute } from './route.js';

/**
 * CFG-002: custom job statuses. Each sits under one fixed job status and is only a label within
 * it: the workflow, scheduling, field and billing rules read the fixed status. When the fixed
 * status changes the custom one is cleared.
 */
const Instant = z.iso.datetime({ offset: true });
const Name = z
  .string()
  .trim()
  .min(1, 'Enter a name')
  .max(CUSTOM_STATUS_NAME_MAX, `Keep it under ${CUSTOM_STATUS_NAME_MAX} characters`);

export const JobCustomStatusSchema = z
  .object({
    id: z.uuid(),
    baseStatus: z.enum(JOB_STATUSES),
    name: z.string(),
    position: z.int(),
    archived: z.boolean(),
    /** Jobs that show it now. */
    jobCount: z.int(),
    version: z.int(),
    updatedAt: Instant,
  })
  .meta({ id: 'JobCustomStatus' });

export const CreateJobCustomStatusSchema = z
  .object({ baseStatus: z.enum(JOB_STATUSES), name: Name })
  .meta({ id: 'CreateJobCustomStatus' });

export const UpdateJobCustomStatusSchema = z
  .object({ name: Name, position: z.int().min(0).max(1000), archived: z.boolean() })
  .partial()
  .extend({ version: z.int().min(1) })
  .meta({ id: 'UpdateJobCustomStatus' });

export const SetJobCustomStatusSchema = z
  .object({
    /** A custom status under the job's current status, or null to clear it. */
    customStatusId: z.uuid().nullable(),
    version: z.int().min(1),
  })
  .meta({ id: 'SetJobCustomStatus' });

export type JobCustomStatus = z.infer<typeof JobCustomStatusSchema>;
export type CreateJobCustomStatusInput = z.output<typeof CreateJobCustomStatusSchema>;
export type UpdateJobCustomStatusInput = z.output<typeof UpdateJobCustomStatusSchema>;
export type SetJobCustomStatusInput = z.output<typeof SetJobCustomStatusSchema>;

const manage = { kind: 'organization', permission: 'organization.settings.manage' } as const;

export const jobStatusRoutes = {
  list: defineRoute({
    operationId: 'listJobCustomStatuses',
    method: 'get',
    path: '/job-statuses',
    summary: 'Custom job statuses under each fixed status, archived ones included (CFG-002)',
    tags: ['Settings'],
    // Every member reads them: job screens show and offer them.
    access: { kind: 'organization' },
    responses: { 200: z.object({ data: z.array(JobCustomStatusSchema) }) },
  }),
  create: defineRoute({
    operationId: 'createJobCustomStatus',
    method: 'post',
    path: '/job-statuses',
    summary: 'Add a custom status under a fixed job status (CFG-002)',
    tags: ['Settings'],
    access: manage,
    request: { body: CreateJobCustomStatusSchema },
    responses: { 201: JobCustomStatusSchema },
    errors: [409],
  }),
  update: defineRoute({
    operationId: 'updateJobCustomStatus',
    method: 'patch',
    path: '/job-statuses/{statusId}',
    summary:
      'Rename, reorder, archive or restore a custom job status; its fixed status never changes',
    tags: ['Settings'],
    access: manage,
    request: { params: z.object({ statusId: z.uuid() }), body: UpdateJobCustomStatusSchema },
    responses: { 200: JobCustomStatusSchema },
    errors: [404, 409],
  }),
} as const;
