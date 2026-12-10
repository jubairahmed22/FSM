import { Inject, Injectable } from '@nestjs/common';
import type {
  ChecklistAnswerInput,
  ChecklistExceptionInput,
  ChecklistFieldInput,
  ChecklistReasonInput,
  ChecklistRun,
  ChecklistTemplate,
  ChecklistTemplateListQuery,
  ChecklistTemplateSummary,
  CompleteJobInput,
  CompletionStatus,
  CreateChecklistTemplateInput,
  Signature,
  StartChecklistInput,
  UpdateChecklistTemplateInput,
} from '@fsm/contracts';
import {
  checkTemplateFields,
  COMPLETABLE_JOB_STATUSES,
  isOverridable,
  type ChecklistField,
  type JobStatus,
} from '@fsm/domain';
import {
  and,
  asc,
  checklistRuns,
  checklistTemplates,
  checklistTemplateVersions,
  desc,
  eq,
  isNotNull,
  isNull,
  jobs,
  jobVisits,
  recordAuditEvent,
  sql,
  withTenant,
  workProjects,
  type DatabaseHandle,
  type Transaction,
} from '@fsm/database';
import { ApiError, RequestValidationError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { DATABASE } from '../../database/database.module.js';
import {
  applyAnswer,
  applyException,
  auditRun,
  completionBlocked,
  jobBlockers,
  loadRun,
  loadRuns,
  loadSignatures,
  lockRun,
  presentBlockers,
  submitRun,
} from './checklist-rules.js';

const templateNotFound = () =>
  new ApiError(404, 'checklist_template_not_found', 'Checklist template not found.');
const jobNotFound = () => new ApiError(404, 'job_not_found', 'Job not found.');
const conflict = () =>
  new ApiError(409, 'version_conflict', 'Someone else changed this. Reload and try again.');

type TemplateRow = typeof checklistTemplates.$inferSelect;
type Access = 'read' | 'answer';

function sameFields(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Checklist templates, checklists on jobs, signatures and job completion (VIS-016, JOB-004/005,
 * TEC-005). Technicians reach the same rules through the field API.
 */
@Injectable()
export class ChecklistsService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  private tx<T>(tenant: TenantContext, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(this.database.db, tenant, fn);
  }

  private audit(
    tx: Transaction,
    tenant: TenantContext,
    action: string,
    entity: { type: string; id: string },
    metadata: Record<string, unknown>,
  ) {
    return recordAuditEvent(tx, {
      organizationId: tenant.organizationId,
      actor: { type: 'user', userId: tenant.userId },
      action,
      entityType: entity.type,
      entityId: entity.id,
      request: currentRequestContext(),
      metadata,
    });
  }

  // ---- Templates ------------------------------------------------------------------------------

  private async latestVersion(tx: Transaction, org: string, templateId: string) {
    const [v] = await tx
      .select()
      .from(checklistTemplateVersions)
      .where(
        and(
          eq(checklistTemplateVersions.organizationId, org),
          eq(checklistTemplateVersions.templateId, templateId),
        ),
      )
      .orderBy(desc(checklistTemplateVersions.number))
      .limit(1);
    return v ?? null;
  }

  private summary(
    t: TemplateRow,
    latest: { fields: unknown; name: string } | null,
  ): ChecklistTemplateSummary {
    const fields = t.draftFields as unknown as ChecklistField[];
    return {
      id: t.id,
      name: t.name,
      description: t.description,
      publishedVersion: t.publishedVersion,
      hasUnpublishedChanges:
        !latest || latest.name !== t.name || !sameFields(latest.fields, t.draftFields),
      fieldCount: fields.length,
      archivedAt: t.archivedAt?.toISOString() ?? null,
      updatedAt: t.updatedAt.toISOString(),
      version: t.version,
    };
  }

  private async template(
    tx: Transaction,
    tenant: TenantContext,
    id: string,
    lock = false,
  ): Promise<TemplateRow> {
    const q = tx
      .select()
      .from(checklistTemplates)
      .where(
        and(
          eq(checklistTemplates.organizationId, tenant.organizationId),
          eq(checklistTemplates.id, id),
        ),
      );
    const [row] = lock ? await q.for('update') : await q;
    if (!row) throw templateNotFound();
    return row;
  }

  private async presentTemplate(
    tx: Transaction,
    tenant: TenantContext,
    id: string,
  ): Promise<ChecklistTemplate> {
    const t = await this.template(tx, tenant, id);
    const versions = await tx
      .select({
        v: checklistTemplateVersions,
        publishedByName: sql<
          string | null
        >`(select u.name from users u where u.id = "checklist_template_versions"."published_by_user_id")`,
      })
      .from(checklistTemplateVersions)
      .where(
        and(
          eq(checklistTemplateVersions.organizationId, tenant.organizationId),
          eq(checklistTemplateVersions.templateId, id),
        ),
      )
      .orderBy(desc(checklistTemplateVersions.number));
    const latest = versions[0]?.v ?? null;
    return {
      ...this.summary(t, latest),
      fields: t.draftFields as unknown as ChecklistField[],
      versions: versions.map(({ v, publishedByName }) => ({
        id: v.id,
        number: v.number,
        publishedAt: v.publishedAt.toISOString(),
        publishedBy: v.publishedByUserId
          ? { id: v.publishedByUserId, name: publishedByName ?? '' }
          : null,
      })),
    };
  }

  listTemplates(
    tenant: TenantContext,
    query: ChecklistTemplateListQuery,
  ): Promise<{ data: ChecklistTemplateSummary[] }> {
    return this.tx(tenant, async (tx) => {
      const rows = await tx
        .select({
          t: checklistTemplates,
          latest: sql<{ name: string; fields: unknown } | null>`(
            select json_build_object('name', v.name, 'fields', v.fields)
            from checklist_template_versions v
            where v.organization_id = "checklist_templates"."organization_id"
              and v.template_id = "checklist_templates"."id"
            order by v.number desc limit 1)`,
        })
        .from(checklistTemplates)
        .where(
          and(
            eq(checklistTemplates.organizationId, tenant.organizationId),
            query.archived
              ? isNotNull(checklistTemplates.archivedAt)
              : isNull(checklistTemplates.archivedAt),
            query.published === undefined
              ? undefined
              : query.published
                ? isNotNull(checklistTemplates.publishedVersion)
                : isNull(checklistTemplates.publishedVersion),
          ),
        )
        .orderBy(asc(checklistTemplates.name), asc(checklistTemplates.id));
      return { data: rows.map(({ t, latest }) => this.summary(t, latest)) };
    });
  }

  getTemplate(tenant: TenantContext, id: string) {
    return this.tx(tenant, (tx) => this.presentTemplate(tx, tenant, id));
  }

  createTemplate(tenant: TenantContext, input: CreateChecklistTemplateInput) {
    return this.tx(tenant, async (tx) => {
      const [row] = await tx
        .insert(checklistTemplates)
        .values({
          organizationId: tenant.organizationId,
          name: input.name,
          description: input.description,
          draftFields: input.fields as unknown as Record<string, unknown>[],
          createdByUserId: tenant.userId,
        })
        .returning({ id: checklistTemplates.id });
      await this.audit(
        tx,
        tenant,
        'checklist_template.created',
        { type: 'checklist_template', id: row!.id },
        { name: input.name, fields: input.fields.length },
      );
      return this.presentTemplate(tx, tenant, row!.id);
    });
  }

  updateTemplate(tenant: TenantContext, id: string, input: UpdateChecklistTemplateInput) {
    return this.tx(tenant, async (tx) => {
      const t = await this.template(tx, tenant, id, true);
      if (t.version !== input.version) throw conflict();
      if (t.archivedAt) {
        throw new ApiError(409, 'template_archived', 'Restore the template before editing it.');
      }
      const changes: Partial<typeof checklistTemplates.$inferInsert> = {};
      if (input.name !== undefined) changes.name = input.name;
      if (input.description !== undefined) changes.description = input.description;
      if (input.fields !== undefined) {
        changes.draftFields = input.fields as unknown as Record<string, unknown>[];
      }
      await tx
        .update(checklistTemplates)
        .set({ ...changes, version: sql`${checklistTemplates.version} + 1` })
        .where(
          and(
            eq(checklistTemplates.organizationId, tenant.organizationId),
            eq(checklistTemplates.id, id),
          ),
        );
      await this.audit(
        tx,
        tenant,
        'checklist_template.updated',
        { type: 'checklist_template', id },
        { name: input.name ?? t.name, changed: Object.keys(changes) },
      );
      return this.presentTemplate(tx, tenant, id);
    });
  }

  publishTemplate(tenant: TenantContext, id: string, version: number) {
    return this.tx(tenant, async (tx) => {
      const t = await this.template(tx, tenant, id, true);
      if (t.version !== version) throw conflict();
      if (t.archivedAt) {
        throw new ApiError(409, 'template_archived', 'Restore the template before publishing.');
      }
      const fields = t.draftFields as unknown as ChecklistFieldInput[];
      const issues = checkTemplateFields(fields);
      if (issues.length > 0) {
        throw new RequestValidationError(
          issues.map((i) => ({
            path: i.index < 0 ? 'fields' : `fields.${i.index}`,
            code: 'invalid_template',
            message: i.message,
          })),
        );
      }
      const latest = await this.latestVersion(tx, tenant.organizationId, id);
      if (latest && latest.name === t.name && sameFields(latest.fields, t.draftFields)) {
        throw new ApiError(
          409,
          'nothing_to_publish',
          `Version ${latest.number} already matches the draft.`,
        );
      }
      const number = (latest?.number ?? 0) + 1;
      await tx.insert(checklistTemplateVersions).values({
        organizationId: tenant.organizationId,
        templateId: id,
        number,
        name: t.name,
        fields: t.draftFields,
        publishedByUserId: tenant.userId,
      });
      await tx
        .update(checklistTemplates)
        .set({ publishedVersion: number, version: sql`${checklistTemplates.version} + 1` })
        .where(
          and(
            eq(checklistTemplates.organizationId, tenant.organizationId),
            eq(checklistTemplates.id, id),
          ),
        );
      await this.audit(
        tx,
        tenant,
        'checklist_template.published',
        { type: 'checklist_template', id },
        { name: t.name, number, fields: fields.length },
      );
      return this.presentTemplate(tx, tenant, id);
    });
  }

  setArchived(tenant: TenantContext, id: string, version: number, archived: boolean) {
    return this.tx(tenant, async (tx) => {
      const t = await this.template(tx, tenant, id, true);
      if (t.version !== version) throw conflict();
      if (Boolean(t.archivedAt) === archived) return this.presentTemplate(tx, tenant, id);
      await tx
        .update(checklistTemplates)
        .set({
          archivedAt: archived ? new Date() : null,
          version: sql`${checklistTemplates.version} + 1`,
        })
        .where(
          and(
            eq(checklistTemplates.organizationId, tenant.organizationId),
            eq(checklistTemplates.id, id),
          ),
        );
      await this.audit(
        tx,
        tenant,
        archived ? 'checklist_template.archived' : 'checklist_template.restored',
        { type: 'checklist_template', id },
        { name: t.name },
      );
      return this.presentTemplate(tx, tenant, id);
    });
  }

  // ---- Checklists on jobs ---------------------------------------------------------------------

  /**
   * The job, if the caller may see it (`read`) or answer its checklists (`answer`). Technicians
   * qualify through an active assignment on one of its visits.
   */
  private async job(
    tx: Transaction,
    tenant: TenantContext,
    jobId: string,
    access: Access,
    lock = false,
  ) {
    const q = tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.organizationId, tenant.organizationId), eq(jobs.id, jobId)));
    const [job] = lock ? await q.for('update') : await q;
    if (!job) throw jobNotFound();
    const office = access === 'read' ? 'job.read' : 'job.update';
    if (tenant.permissions.has(office)) return job;
    const [assigned] = await tx
      .execute<{ ok: number }>(
        sql`select 1 as ok
      from job_visits v join visit_assignments a
        on a.organization_id = v.organization_id and a.visit_id = v.id
      where v.organization_id = ${tenant.organizationId} and v.job_id = ${jobId}
        and a.user_id = ${tenant.userId} and a.status <> 'removed' limit 1`,
      )
      .then((r) => r.rows);
    if (!assigned) {
      if (tenant.permissions.has('job.read')) {
        throw new ApiError(403, 'forbidden', 'You cannot change this job’s checklists.');
      }
      throw jobNotFound();
    }
    if (access === 'answer' && !tenant.permissions.has('job.execute_assigned')) {
      throw new ApiError(403, 'forbidden', 'Your role cannot answer checklists.');
    }
    return job;
  }

  private async runJob(tx: Transaction, tenant: TenantContext, runId: string, access: Access) {
    const [ref] = await tx
      .select({ jobId: checklistRuns.jobId })
      .from(checklistRuns)
      .where(
        and(eq(checklistRuns.organizationId, tenant.organizationId), eq(checklistRuns.id, runId)),
      );
    if (!ref) throw new ApiError(404, 'checklist_not_found', 'Checklist not found.');
    try {
      return await this.job(tx, tenant, ref.jobId, access, true);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        throw new ApiError(404, 'checklist_not_found', 'Checklist not found.');
      }
      throw e;
    }
  }

  listRuns(tenant: TenantContext, jobId: string): Promise<{ data: ChecklistRun[] }> {
    return this.tx(tenant, async (tx) => {
      await this.job(tx, tenant, jobId, 'read');
      return { data: await loadRuns(tx, tenant.organizationId, eq(checklistRuns.jobId, jobId)) };
    });
  }

  startRun(tenant: TenantContext, jobId: string, input: StartChecklistInput) {
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const job = await this.job(tx, tenant, jobId, 'answer', true);
      if (job.status === 'completed' || job.status === 'cancelled') {
        throw new ApiError(409, 'job_closed', `A ${job.status} job cannot get new checklists.`);
      }
      const t = await this.template(tx, tenant, input.templateId);
      if (t.archivedAt) {
        throw new ApiError(409, 'template_archived', 'This template is archived.');
      }
      const latest = await this.latestVersion(tx, org, t.id);
      if (!latest) {
        throw new ApiError(409, 'template_unpublished', 'Publish the template before using it.');
      }
      if (input.visitId) {
        const [visit] = await tx
          .select({ status: jobVisits.status })
          .from(jobVisits)
          .where(
            and(
              eq(jobVisits.organizationId, org),
              eq(jobVisits.id, input.visitId),
              eq(jobVisits.jobId, jobId),
            ),
          );
        if (!visit) {
          throw new RequestValidationError([
            { path: 'body.visitId', code: 'unknown_visit', message: 'Pick a visit of this job' },
          ]);
        }
        if (['completed', 'cancelled', 'missed'].includes(visit.status)) {
          throw new ApiError(409, 'visit_closed', `A ${visit.status} visit cannot get checklists.`);
        }
      }
      const [project] = await tx
        .select({ id: workProjects.id })
        .from(workProjects)
        .where(and(eq(workProjects.organizationId, org), eq(workProjects.jobId, jobId)));
      if (!project) throw new ApiError(409, 'no_project', 'This job has no project.');
      const [run] = await tx
        .insert(checklistRuns)
        .values({
          organizationId: org,
          projectId: project.id,
          jobId,
          visitId: input.visitId,
          templateVersionId: latest.id,
          required: input.required,
          createdByUserId: tenant.userId,
        })
        .returning();
      await auditRun(tx, tenant, run!, 'checklist.started', {
        name: latest.name,
        templateVersion: latest.number,
        required: input.required,
      });
      return loadRun(tx, org, run!.id);
    });
  }

  answer(tenant: TenantContext, runId: string, input: ChecklistAnswerInput) {
    return this.tx(tenant, async (tx) => {
      await this.runJob(tx, tenant, runId, 'answer');
      const run = await lockRun(tx, tenant.organizationId, runId);
      await applyAnswer(tx, tenant, run, input, new Date());
      return loadRun(tx, tenant.organizationId, runId);
    });
  }

  exception(tenant: TenantContext, runId: string, input: ChecklistExceptionInput) {
    return this.tx(tenant, async (tx) => {
      await this.runJob(tx, tenant, runId, 'read');
      const run = await lockRun(tx, tenant.organizationId, runId);
      await applyException(tx, tenant, run, input);
      return loadRun(tx, tenant.organizationId, runId);
    });
  }

  submit(tenant: TenantContext, runId: string, version: number) {
    return this.tx(tenant, async (tx) => {
      await this.runJob(tx, tenant, runId, 'answer');
      const run = await lockRun(tx, tenant.organizationId, runId);
      if (run.version !== version) throw conflict();
      await submitRun(tx, tenant, run);
      return loadRun(tx, tenant.organizationId, runId);
    });
  }

  reopen(tenant: TenantContext, runId: string, input: ChecklistReasonInput) {
    return this.tx(tenant, async (tx) => {
      const job = await this.runJob(tx, tenant, runId, 'answer');
      const run = await lockRun(tx, tenant.organizationId, runId);
      if (run.version !== input.version) throw conflict();
      if (run.status !== 'submitted') {
        throw new ApiError(409, 'checklist_not_submitted', 'Only a submitted checklist reopens.');
      }
      if (job.status === 'completed' || job.status === 'cancelled') {
        throw new ApiError(409, 'job_closed', `The job is ${job.status}.`);
      }
      await tx
        .update(checklistRuns)
        .set({
          status: 'open',
          submittedAt: null,
          submittedByUserId: null,
          version: sql`${checklistRuns.version} + 1`,
        })
        .where(
          and(eq(checklistRuns.organizationId, tenant.organizationId), eq(checklistRuns.id, runId)),
        );
      await auditRun(tx, tenant, run, 'checklist.reopened', { reason: input.reason });
      return loadRun(tx, tenant.organizationId, runId);
    });
  }

  cancel(tenant: TenantContext, runId: string, input: ChecklistReasonInput) {
    return this.tx(tenant, async (tx) => {
      await this.runJob(tx, tenant, runId, 'answer');
      const run = await lockRun(tx, tenant.organizationId, runId);
      if (run.version !== input.version) throw conflict();
      if (run.status === 'cancelled') return loadRun(tx, tenant.organizationId, runId);
      await tx
        .update(checklistRuns)
        .set({
          status: 'cancelled',
          cancelledAt: new Date(),
          cancelledByUserId: tenant.userId,
          cancelReason: input.reason,
          version: sql`${checklistRuns.version} + 1`,
        })
        .where(
          and(eq(checklistRuns.organizationId, tenant.organizationId), eq(checklistRuns.id, runId)),
        );
      await auditRun(tx, tenant, run, 'checklist.cancelled', {
        reason: input.reason,
        from: run.status,
      });
      return loadRun(tx, tenant.organizationId, runId);
    });
  }

  signatures(tenant: TenantContext, jobId: string): Promise<{ data: Signature[] }> {
    return this.tx(tenant, async (tx) => {
      await this.job(tx, tenant, jobId, 'read');
      return { data: await loadSignatures(tx, tenant.organizationId, jobId) };
    });
  }

  // ---- Completion (JOB-005) -------------------------------------------------------------------

  completion(tenant: TenantContext, jobId: string): Promise<CompletionStatus> {
    return this.tx(tenant, async (tx) => {
      const job = await this.job(tx, tenant, jobId, 'read');
      const blockers = await jobBlockers(tx, tenant.organizationId, job);
      const open = COMPLETABLE_JOB_STATUSES.includes(job.status as JobStatus);
      return {
        blockers: presentBlockers(blockers),
        canComplete: open && blockers.length === 0 && tenant.permissions.has('job.complete'),
        canOverride:
          open && blockers.every(isOverridable) && tenant.permissions.has('job.complete_override'),
      };
    });
  }

  complete(tenant: TenantContext, jobId: string, input: CompleteJobInput) {
    return this.tx(tenant, async (tx) => {
      const job = await this.job(tx, tenant, jobId, 'read', true);
      if (job.version !== input.version) throw conflict();
      if (!COMPLETABLE_JOB_STATUSES.includes(job.status as JobStatus)) {
        throw new ApiError(
          409,
          'invalid_transition',
          `A ${job.status.replace('_', ' ')} job cannot be completed.`,
        );
      }
      const blockers = await jobBlockers(tx, tenant.organizationId, job);
      const hard = blockers.filter((b) => !isOverridable(b));
      if (hard.length > 0) throw completionBlocked(hard, 'job');
      if (blockers.length > 0 && !input.override) throw completionBlocked(blockers, 'job');
      if (input.override && !tenant.permissions.has('job.complete_override')) {
        throw new ApiError(403, 'forbidden', 'Your role cannot override completion requirements.');
      }
      if (!input.override && !tenant.permissions.has('job.complete')) {
        throw new ApiError(
          403,
          'forbidden',
          'Your role completes jobs only with an override reason.',
        );
      }
      const overridden = input.override !== undefined && blockers.length > 0;
      await tx
        .update(jobs)
        .set({
          status: 'completed',
          statusChangedAt: sql`now()`,
          statusReason: overridden ? input.override!.reason : null,
          version: sql`${jobs.version} + 1`,
        })
        .where(and(eq(jobs.organizationId, tenant.organizationId), eq(jobs.id, jobId)));
      await this.audit(
        tx,
        tenant,
        overridden ? 'job.completed_with_override' : 'job.completed',
        { type: 'job', id: jobId },
        {
          customerId: job.customerId,
          number: job.number,
          from: job.status,
          ...(overridden
            ? {
                reason: input.override!.reason,
                overridden: presentBlockers(blockers).map((b) => b.message),
              }
            : {}),
        },
      );
      return { id: jobId, status: 'completed', version: job.version + 1 };
    });
  }
}
