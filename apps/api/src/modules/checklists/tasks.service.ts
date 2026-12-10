import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateTaskInput,
  MyTaskListQuery,
  Task,
  TaskListQuery,
  UpdateTaskInput,
} from '@fsm/contracts';
import {
  and,
  asc,
  eq,
  jobs,
  jobVisits,
  mediaAssets,
  memberships,
  projectTasks,
  recordAuditEvent,
  sql,
  withTenant,
  workProjects,
  type DatabaseHandle,
  type SQL,
  type Transaction,
} from '@fsm/database';
import { ApiError, RequestValidationError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { DATABASE } from '../../database/database.module.js';
import { ProjectsService } from '../projects/projects.service.js';

const taskNotFound = () => new ApiError(404, 'task_not_found', 'Task not found.');
const invalid = (path: string, code: string, message: string) =>
  new RequestValidationError([{ path, code, message }]);

/** Project tasks (VIS-015): one-off work with an owner, a due date and an optional photo pin. */
@Injectable()
export class TasksService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
  ) {}

  private tx<T>(tenant: TenantContext, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(this.database.db, tenant, fn);
  }

  private async select(tx: Transaction, tenant: TenantContext, where: SQL | undefined) {
    const rows = await tx
      .select({
        task: projectTasks,
        projectName: workProjects.name,
        job: { id: jobs.id, number: jobs.number },
        assigneeName: sql<
          string | null
        >`(select u.name from users u where u.id = "project_tasks"."assignee_user_id")`,
        completedByName: sql<
          string | null
        >`(select u.name from users u where u.id = "project_tasks"."completed_by_user_id")`,
        createdByName: sql<
          string | null
        >`(select u.name from users u where u.id = "project_tasks"."created_by_user_id")`,
      })
      .from(projectTasks)
      .innerJoin(
        workProjects,
        and(
          eq(workProjects.organizationId, projectTasks.organizationId),
          eq(workProjects.id, projectTasks.projectId),
        ),
      )
      .leftJoin(
        jobs,
        and(eq(jobs.organizationId, workProjects.organizationId), eq(jobs.id, workProjects.jobId)),
      )
      .where(and(eq(projectTasks.organizationId, tenant.organizationId), where))
      .orderBy(
        sql`case ${projectTasks.status} when 'open' then 0 when 'done' then 1 else 2 end`,
        sql`${projectTasks.dueAt} asc nulls last`,
        asc(projectTasks.id),
      );
    const canManage = tenant.permissions.has('task.manage');
    return rows.map((r): Task => ({
      id: r.task.id,
      project: { id: r.task.projectId, name: r.projectName },
      job: r.job?.id ? { id: r.job.id, number: r.job.number } : null,
      visitId: r.task.visitId,
      mediaId: r.task.mediaId,
      anchor:
        r.task.anchorX === null || r.task.anchorY === null
          ? null
          : { x: r.task.anchorX, y: r.task.anchorY },
      title: r.task.title,
      details: r.task.details,
      priority: r.task.priority,
      assignee: r.task.assigneeUserId
        ? { id: r.task.assigneeUserId, name: r.assigneeName ?? '' }
        : null,
      dueAt: r.task.dueAt?.toISOString() ?? null,
      status: r.task.status,
      completedAt: r.task.completedAt?.toISOString() ?? null,
      completedBy: r.task.completedByUserId
        ? { id: r.task.completedByUserId, name: r.completedByName ?? '' }
        : null,
      createdBy: r.task.createdByUserId
        ? { id: r.task.createdByUserId, name: r.createdByName ?? '' }
        : null,
      createdAt: r.task.createdAt.toISOString(),
      canEdit: canManage,
      version: r.task.version,
    }));
  }

  private async one(tx: Transaction, tenant: TenantContext, id: string) {
    const [task] = await this.select(tx, tenant, eq(projectTasks.id, id));
    if (!task) throw taskNotFound();
    return task;
  }

  private audit(
    tx: Transaction,
    tenant: TenantContext,
    action: string,
    projectId: string,
    metadata: Record<string, unknown>,
  ) {
    return recordAuditEvent(tx, {
      organizationId: tenant.organizationId,
      actor: { type: 'user', userId: tenant.userId },
      action,
      entityType: 'project',
      entityId: projectId,
      request: currentRequestContext(),
      metadata,
    });
  }

  private async checkAssignee(tx: Transaction, tenant: TenantContext, userId: string | null) {
    if (!userId) return;
    const [m] = await tx
      .select({ status: memberships.status })
      .from(memberships)
      .where(
        and(eq(memberships.organizationId, tenant.organizationId), eq(memberships.userId, userId)),
      );
    if (!m || m.status !== 'active') {
      throw invalid('body.assigneeUserId', 'invalid_assignee', 'Choose an active team member');
    }
  }

  list(tenant: TenantContext, projectId: string, query: TaskListQuery) {
    return this.tx(tenant, async (tx) => {
      await this.projects.project(tx, tenant, projectId);
      return {
        data: await this.select(
          tx,
          tenant,
          and(
            eq(projectTasks.projectId, projectId),
            query.status ? eq(projectTasks.status, query.status) : undefined,
          ),
        ),
      };
    });
  }

  mine(tenant: TenantContext, query: MyTaskListQuery) {
    return this.tx(tenant, async (tx) => ({
      data: await this.select(
        tx,
        tenant,
        and(
          eq(projectTasks.assigneeUserId, tenant.userId),
          eq(projectTasks.status, query.status),
          query.visitId ? eq(projectTasks.visitId, query.visitId) : undefined,
        ),
      ),
    }));
  }

  create(tenant: TenantContext, projectId: string, input: CreateTaskInput) {
    return this.tx(tenant, async (tx) => {
      const project = await this.projects.project(tx, tenant, projectId);
      await this.checkAssignee(tx, tenant, input.assigneeUserId);
      if (input.visitId) {
        const [visit] = project.jobId
          ? await tx
              .select({ id: jobVisits.id })
              .from(jobVisits)
              .where(
                and(
                  eq(jobVisits.organizationId, tenant.organizationId),
                  eq(jobVisits.id, input.visitId),
                  eq(jobVisits.jobId, project.jobId),
                ),
              )
          : [];
        if (!visit)
          throw invalid('body.visitId', 'invalid_visit', "Choose one of this job's visits");
      }
      if (input.anchor && !input.mediaId) {
        throw invalid('body.anchor', 'anchor_without_media', 'Pin a point only on a photo');
      }
      if (input.mediaId) {
        const [media] = await tx
          .select({ id: mediaAssets.id })
          .from(mediaAssets)
          .where(
            and(
              eq(mediaAssets.organizationId, tenant.organizationId),
              eq(mediaAssets.id, input.mediaId),
              eq(mediaAssets.projectId, projectId),
            ),
          );
        if (!media)
          throw invalid('body.mediaId', 'invalid_media', 'Choose a photo of this project');
      }
      const [row] = await tx
        .insert(projectTasks)
        .values({
          organizationId: tenant.organizationId,
          projectId,
          visitId: input.visitId,
          mediaId: input.mediaId,
          anchorX: input.anchor?.x ?? null,
          anchorY: input.anchor?.y ?? null,
          title: input.title,
          details: input.details,
          priority: input.priority,
          assigneeUserId: input.assigneeUserId,
          dueAt: input.dueAt ? new Date(input.dueAt) : null,
          createdByUserId: tenant.userId,
        })
        .returning({ id: projectTasks.id });
      await this.audit(tx, tenant, 'task.created', projectId, {
        taskId: row!.id,
        title: input.title,
        assigneeUserId: input.assigneeUserId,
      });
      return this.one(tx, tenant, row!.id);
    });
  }

  update(tenant: TenantContext, id: string, input: UpdateTaskInput) {
    return this.tx(tenant, async (tx) => {
      const [task] = await tx
        .select()
        .from(projectTasks)
        .where(and(eq(projectTasks.organizationId, tenant.organizationId), eq(projectTasks.id, id)))
        .for('update');
      if (!task) throw taskNotFound();
      try {
        await this.projects.project(tx, tenant, task.projectId);
      } catch {
        throw taskNotFound();
      }
      if (task.version !== input.version) {
        throw new ApiError(409, 'version_conflict', 'Someone else changed this task. Reload.');
      }
      const { version, status, ...fields } = input;
      void version;
      const editsFields = Object.values(fields).some((v) => v !== undefined);
      const manager = tenant.permissions.has('task.manage');
      const assignee = task.assigneeUserId === tenant.userId;
      if (!manager && (editsFields || !assignee)) {
        throw new ApiError(
          403,
          'forbidden',
          assignee
            ? 'You can mark your task done or reopen it; ask the office to change it.'
            : 'Only the office or the assignee can change this task.',
        );
      }
      if (!manager && status === 'cancelled') {
        throw new ApiError(403, 'forbidden', 'Ask the office to cancel this task.');
      }
      if (fields.assigneeUserId !== undefined) {
        await this.checkAssignee(tx, tenant, fields.assigneeUserId);
      }
      const changes: Partial<typeof projectTasks.$inferInsert> = {};
      if (fields.title !== undefined) changes.title = fields.title;
      if (fields.details !== undefined) changes.details = fields.details;
      if (fields.priority !== undefined) changes.priority = fields.priority;
      if (fields.assigneeUserId !== undefined) changes.assigneeUserId = fields.assigneeUserId;
      if (fields.dueAt !== undefined) changes.dueAt = fields.dueAt ? new Date(fields.dueAt) : null;
      if (status !== undefined && status !== task.status) {
        changes.status = status;
        changes.completedAt = status === 'done' ? new Date() : null;
        changes.completedByUserId = status === 'done' ? tenant.userId : null;
      }
      await tx
        .update(projectTasks)
        .set({ ...changes, version: sql`${projectTasks.version} + 1` })
        .where(
          and(eq(projectTasks.organizationId, tenant.organizationId), eq(projectTasks.id, id)),
        );
      await this.audit(
        tx,
        tenant,
        changes.status === 'done'
          ? 'task.completed'
          : changes.status
            ? `task.${changes.status === 'open' ? 'reopened' : 'cancelled'}`
            : 'task.updated',
        task.projectId,
        { taskId: id, title: changes.title ?? task.title, changed: Object.keys(changes) },
      );
      return this.one(tx, tenant, id);
    });
  }
}
