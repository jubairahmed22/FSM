import { z } from 'zod';
import { defineRoute } from './route.js';

const Instant = z.iso.datetime({ offset: true });
const Ref = z.object({ id: z.uuid(), name: z.string() });

export const TASK_STATUSES = ['open', 'done', 'cancelled'] as const;
export const TASK_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;

const Anchor = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) });

/** A one-off project task (VIS-015), optionally pinned to a point on a photo. */
export const TaskSchema = z
  .object({
    id: z.uuid(),
    project: z.object({ id: z.uuid(), name: z.string() }),
    job: z.object({ id: z.uuid(), number: z.string() }).nullable(),
    visitId: z.uuid().nullable(),
    mediaId: z.uuid().nullable(),
    anchor: Anchor.nullable(),
    title: z.string(),
    details: z.string(),
    priority: z.enum(TASK_PRIORITIES),
    assignee: Ref.nullable(),
    dueAt: Instant.nullable(),
    status: z.enum(TASK_STATUSES),
    completedAt: Instant.nullable(),
    completedBy: Ref.nullable(),
    createdBy: Ref.nullable(),
    createdAt: Instant,
    /** The caller may edit everything (`task.manage`); assignees may only change the status. */
    canEdit: z.boolean(),
    version: z.int(),
  })
  .meta({ id: 'Task' });

export const TaskListQuerySchema = z.object({
  status: z.enum(TASK_STATUSES).optional(),
});

export const MyTaskListQuerySchema = z.object({
  status: z.enum(TASK_STATUSES).default('open'),
  visitId: z.uuid().optional(),
});

const Editable = {
  title: z.string().trim().min(1, 'Give the task a title').max(200),
  details: z.string().trim().max(5000),
  priority: z.enum(TASK_PRIORITIES),
  assigneeUserId: z.uuid().nullable(),
  dueAt: Instant.nullable(),
};

export const CreateTaskSchema = z
  .object({
    ...Editable,
    details: Editable.details.default(''),
    priority: Editable.priority.default('normal'),
    assigneeUserId: Editable.assigneeUserId.default(null),
    dueAt: Editable.dueAt.default(null),
    visitId: z.uuid().nullable().default(null),
    /** Pins the task to a photo of the project, optionally at a point. */
    mediaId: z.uuid().nullable().default(null),
    anchor: Anchor.nullable().default(null),
  })
  .meta({ id: 'CreateTask' });

export const UpdateTaskSchema = z
  .object({
    title: Editable.title.optional(),
    details: Editable.details.optional(),
    priority: Editable.priority.optional(),
    assigneeUserId: Editable.assigneeUserId.optional(),
    dueAt: Editable.dueAt.optional(),
    status: z.enum(TASK_STATUSES).optional(),
    version: z.int().min(1),
  })
  .meta({ id: 'UpdateTask' });

export type Task = z.infer<typeof TaskSchema>;
export type TaskListQuery = z.output<typeof TaskListQuerySchema>;
export type MyTaskListQuery = z.output<typeof MyTaskListQuerySchema>;
export type CreateTaskInput = z.output<typeof CreateTaskSchema>;
export type UpdateTaskInput = z.output<typeof UpdateTaskSchema>;

const projectRead = {
  kind: 'organization',
  anyPermission: ['project.read', 'project.read_assigned'],
} as const;

export const taskRoutes = {
  list: defineRoute({
    operationId: 'listProjectTasks',
    method: 'get',
    path: '/projects/{projectId}/tasks',
    summary: 'Tasks on a project, open first, then by due date (VIS-015)',
    tags: ['Tasks'],
    access: projectRead,
    request: { params: z.object({ projectId: z.uuid() }), query: TaskListQuerySchema },
    responses: { 200: z.object({ data: z.array(TaskSchema) }) },
    errors: [404],
  }),
  mine: defineRoute({
    operationId: 'listMyTasks',
    method: 'get',
    path: '/tasks/mine',
    summary: 'Tasks assigned to the caller',
    tags: ['Tasks'],
    access: projectRead,
    request: { query: MyTaskListQuerySchema },
    responses: { 200: z.object({ data: z.array(TaskSchema) }) },
  }),
  create: defineRoute({
    operationId: 'createTask',
    method: 'post',
    path: '/projects/{projectId}/tasks',
    summary: 'Add a task, optionally assigned, due and pinned to a photo',
    tags: ['Tasks'],
    access: { kind: 'organization', permission: 'task.manage' },
    request: { params: z.object({ projectId: z.uuid() }), body: CreateTaskSchema },
    responses: { 201: TaskSchema },
    errors: [404],
  }),
  update: defineRoute({
    operationId: 'updateTask',
    method: 'patch',
    path: '/tasks/{taskId}',
    summary: 'Edit a task; its assignee may mark it done or reopen it',
    tags: ['Tasks'],
    access: projectRead,
    request: { params: z.object({ taskId: z.uuid() }), body: UpdateTaskSchema },
    responses: { 200: TaskSchema },
    errors: [404, 409],
  }),
} as const;
