import { Inject, Injectable } from '@nestjs/common';
import type {
  FieldActionInput,
  FieldChecklistAnswerInput,
  FieldChecklistResult,
  FieldChecklistSubmitInput,
  FieldSignatureInput,
  FieldSignatureResult,
  FieldActionResult,
  FieldNoteInput,
  FieldNoteResult,
  FieldVisit,
  FieldVisitListQuery,
  FieldVisitSummary,
} from '@fsm/contracts';
import {
  checkFieldAction,
  checkOccurredAt,
  fieldActions,
  normalizeDecimal,
  type FieldAction,
  type VisitStatus,
} from '@fsm/domain';
import {
  and,
  asc,
  customerContacts,
  customers,
  eq,
  fieldOperations,
  gt,
  inArray,
  isNull,
  jobLineItems,
  jobs,
  jobVisits,
  lt,
  ne,
  or,
  recordAuditEvent,
  serviceLocations,
  signatures,
  sql,
  timeEntries,
  users,
  visitAssignments,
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
import { fieldVisibleCustomFields } from '../custom-fields/custom-fields.service.js';
import { timeEntriesByVisit } from './time-entries.js';
import {
  applyAnswer,
  completionBlocked,
  insertSignature,
  loadRun,
  loadRuns,
  lockRun,
  runNotFound,
  submitRun,
  visitBlockers,
  visitRunsFilter,
} from '../checklists/checklist-rules.js';

const visitNotFound = () => new ApiError(404, 'visit_not_found', 'Visit not found.');
const UNDER_WAY: VisitStatus[] = ['en_route', 'on_site', 'in_progress'];
/** Field work happens on jobs that are booked or under way, not on hold, closed or drafts. */
const ACTIVE_JOB = ['scheduled', 'in_progress'] as const;
const AUDIT_ACTION: Record<FieldAction, string> = {
  en_route: 'visit.en_route',
  arrive: 'visit.arrived',
  start_work: 'visit.work_started',
  complete: 'visit.completed',
};

/**
 * The technician's side of a visit (EPIC-09). Everything is scoped to the caller's own active
 * assignments; office users with `job.read` may look but only assigned people act. Writes
 * carry a device-generated operation id and time, so an offline queue can replay them safely
 * (TEC-006, C-2).
 */
@Injectable()
export class FieldService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
  ) {}

  private tx<T>(tenant: TenantContext, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(this.database.db, tenant, fn);
  }

  private mine(tenant: TenantContext): SQL {
    return sql`exists (select 1 from visit_assignments a
      where a.organization_id = "job_visits"."organization_id" and a.visit_id = "job_visits"."id"
        and a.user_id = ${tenant.userId} and a.status <> 'removed')`;
  }

  private select(tx: Transaction) {
    return tx
      .select({
        visit: jobVisits,
        job: jobs,
        customer: {
          name: customers.displayName,
          phone: customers.phone,
          email: customers.email,
        },
        location: serviceLocations,
      })
      .from(jobVisits)
      .innerJoin(
        jobs,
        and(eq(jobs.organizationId, jobVisits.organizationId), eq(jobs.id, jobVisits.jobId)),
      )
      .innerJoin(customers, eq(customers.id, jobs.customerId))
      .innerJoin(serviceLocations, eq(serviceLocations.id, jobs.serviceLocationId))
      .$dynamic();
  }

  private allowedActions(
    tenant: TenantContext,
    status: VisitStatus,
    jobStatus: string,
    assigned: boolean,
  ): FieldAction[] {
    if (!assigned || !(ACTIVE_JOB as readonly string[]).includes(jobStatus)) return [];
    return fieldActions(status).filter((a) =>
      tenant.permissions.has(a === 'complete' ? 'visit.complete_assigned' : 'job.execute_assigned'),
    );
  }

  private async teams(tx: Transaction, tenant: TenantContext, visitIds: string[]) {
    if (visitIds.length === 0) return [];
    return tx
      .select({
        visitId: visitAssignments.visitId,
        userId: visitAssignments.userId,
        name: users.name,
      })
      .from(visitAssignments)
      .innerJoin(users, eq(users.id, visitAssignments.userId))
      .where(
        and(
          eq(visitAssignments.organizationId, tenant.organizationId),
          inArray(visitAssignments.visitId, visitIds),
          ne(visitAssignments.status, 'removed'),
        ),
      )
      .orderBy(asc(users.name));
  }

  list(tenant: TenantContext, query: FieldVisitListQuery): Promise<{ data: FieldVisitSummary[] }> {
    const from = new Date(query.from);
    const to = new Date(query.to);
    return this.tx(tenant, async (tx) => {
      const rows = await this.select(tx)
        .where(
          and(
            eq(jobVisits.organizationId, tenant.organizationId),
            this.mine(tenant),
            or(
              and(lt(jobVisits.startAt, to), gt(jobVisits.endAt, from)),
              inArray(jobVisits.status, UNDER_WAY),
            ),
          ),
        )
        .orderBy(asc(jobVisits.startAt), asc(jobVisits.id));
      const team = await this.teams(
        tx,
        tenant,
        rows.map((r) => r.visit.id),
      );
      return {
        data: rows.map((r) => ({
          ...summary(r, team),
          actions: this.allowedActions(tenant, r.visit.status, r.job.status, true),
        })),
      };
    });
  }

  private async detail(
    tx: Transaction,
    tenant: TenantContext,
    visitId: string,
  ): Promise<FieldVisit> {
    const org = tenant.organizationId;
    const [row] = await this.select(tx).where(
      and(eq(jobVisits.organizationId, org), eq(jobVisits.id, visitId)),
    );
    if (!row) throw visitNotFound();
    const team = await this.teams(tx, tenant, [visitId]);
    const assigned = team.some((t) => t.userId === tenant.userId);
    if (!assigned && !tenant.permissions.has('job.read')) throw visitNotFound();
    const [contact] = await tx
      .select({
        name: customerContacts.name,
        phone: customerContacts.phone,
        email: customerContacts.email,
      })
      .from(customerContacts)
      .where(
        and(
          eq(customerContacts.organizationId, org),
          eq(customerContacts.customerId, row.job.customerId),
          eq(customerContacts.isPrimary, true),
        ),
      );
    const lines = await tx
      .select({
        name: jobLineItems.name,
        description: jobLineItems.description,
        quantity: jobLineItems.quantity,
        unit: jobLineItems.unit,
      })
      .from(jobLineItems)
      .where(and(eq(jobLineItems.organizationId, org), eq(jobLineItems.jobId, row.job.id)))
      .orderBy(asc(jobLineItems.position));
    const [project] = await tx
      .select({ id: workProjects.id })
      .from(workProjects)
      .where(and(eq(workProjects.organizationId, org), eq(workProjects.jobId, row.job.id)));
    const entries = await timeEntriesByVisit(tx, org, [visitId]);
    const checklists = await loadRuns(tx, org, visitRunsFilter(row.job.id, visitId));
    const signed = await tx
      .select({
        id: signatures.id,
        signerName: signatures.signerName,
        purpose: signatures.purpose,
        signedAt: signatures.signedAt,
      })
      .from(signatures)
      .where(and(eq(signatures.organizationId, org), eq(signatures.jobId, row.job.id)))
      .orderBy(asc(signatures.signedAt));
    const l = row.location;
    const base = summary(row, team);
    return {
      ...base,
      actions: this.allowedActions(tenant, row.visit.status, row.job.status, assigned),
      instructions: row.visit.instructions,
      job: {
        ...base.job,
        description: row.job.description,
        instructions: row.job.instructions,
        instructionsShareable: row.job.instructionsShareable,
        customFields: await fieldVisibleCustomFields(tx, org, row.job.customFields),
      },
      customer: {
        name: row.customer.name,
        phone: row.customer.phone,
        email: row.customer.email,
      },
      contact: contact ? { name: contact.name, phone: contact.phone, email: contact.email } : null,
      location: {
        label: base.location.label,
        line1: l.line1,
        line2: l.line2,
        city: l.city,
        region: l.region,
        postalCode: l.postalCode,
        countryCode: l.countryCode,
        accessInstructions: l.accessInstructions,
        latitude: l.latitude === null ? null : Number(l.latitude),
        longitude: l.longitude === null ? null : Number(l.longitude),
      },
      projectId: project?.id ?? null,
      lines: lines.map((x) => ({ ...x, quantity: normalizeDecimal(x.quantity) })),
      timeEntries: entries.get(visitId) ?? [],
      checklists,
      signatureRequired: row.job.signatureRequired,
      signatures: signed.map((x) => ({ ...x, signedAt: x.signedAt.toISOString() })),
    };
  }

  get(tenant: TenantContext, visitId: string) {
    return this.tx(tenant, (tx) => this.detail(tx, tenant, visitId));
  }

  /**
   * Locks the job and the visit, then looks for an earlier attempt of the same operation.
   * Locking first means two copies of one operation arriving together are serialized, and the
   * second sees the first.
   */
  private async begin(
    tx: Transaction,
    tenant: TenantContext,
    visitId: string,
    operation: {
      operationId: string;
      occurredAt: string;
      kind: 'visit_action' | 'visit_note' | 'visit_checklist' | 'visit_signature';
    },
  ) {
    const org = tenant.organizationId;
    const [found] = await tx
      .select({ jobId: jobVisits.jobId })
      .from(jobVisits)
      .where(and(eq(jobVisits.organizationId, org), eq(jobVisits.id, visitId)));
    if (!found) throw visitNotFound();
    await tx
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(eq(jobs.organizationId, org), eq(jobs.id, found.jobId)))
      .for('update');
    const [visit] = await tx
      .select()
      .from(jobVisits)
      .where(and(eq(jobVisits.organizationId, org), eq(jobVisits.id, visitId)))
      .for('update');
    const [assignment] = await tx
      .select({ id: visitAssignments.id })
      .from(visitAssignments)
      .where(
        and(
          eq(visitAssignments.organizationId, org),
          eq(visitAssignments.visitId, visitId),
          eq(visitAssignments.userId, tenant.userId),
          ne(visitAssignments.status, 'removed'),
        ),
      );
    const [previous] = await tx
      .select()
      .from(fieldOperations)
      .where(
        and(
          eq(fieldOperations.organizationId, org),
          eq(fieldOperations.operationId, operation.operationId),
        ),
      );
    if (previous) {
      if (
        previous.userId !== tenant.userId ||
        previous.visitId !== visitId ||
        previous.kind !== operation.kind
      ) {
        throw new ApiError(
          409,
          'operation_conflict',
          'This operation id was already used for something else.',
        );
      }
      return { replayed: true as const, visit: visit!, jobId: found.jobId };
    }
    if (!assignment) {
      if (!tenant.permissions.has('job.read')) throw visitNotFound();
      throw new ApiError(403, 'not_assigned', 'Only people assigned to this visit can update it.');
    }
    const occurred = new Date(operation.occurredAt);
    const problem = checkOccurredAt(occurred.getTime(), Date.now());
    if (problem) {
      throw new RequestValidationError([
        {
          path: 'body.occurredAt',
          code: problem,
          message:
            problem === 'in_future'
              ? 'The device clock is ahead; check its date and time'
              : 'This change waited too long to sync; enter it again',
        },
      ]);
    }
    const [job] = await tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.organizationId, org), eq(jobs.id, found.jobId)));
    return { replayed: false as const, visit: visit!, job: job!, occurred };
  }

  action(
    tenant: TenantContext,
    visitId: string,
    input: FieldActionInput,
  ): Promise<FieldActionResult> {
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const start = await this.begin(tx, tenant, visitId, { ...input, kind: 'visit_action' });
      if (start.replayed) return { visit: await this.detail(tx, tenant, visitId), replayed: true };
      const { visit, job, occurred } = start;
      const needed =
        input.action === 'complete' ? 'visit.complete_assigned' : 'job.execute_assigned';
      if (!tenant.permissions.has(needed)) {
        throw new ApiError(403, 'forbidden', 'Your role cannot do this on a visit.');
      }
      if (!(ACTIVE_JOB as readonly string[]).includes(job.status)) {
        throw new ApiError(
          409,
          'job_not_active',
          `The job is ${job.status.replace('_', ' ')}; ask the office before continuing.`,
        );
      }
      const check = checkFieldAction(visit.status, input.action);
      if (check.ok && input.action === 'complete') {
        // JOB-005: the visit's required checklists must be submitted first.
        const blockers = await visitBlockers(tx, org, visitId);
        if (blockers.length > 0) throw completionBlocked(blockers, 'visit');
      }
      if (!check.ok) {
        throw new ApiError(
          409,
          'invalid_transition',
          `A visit that is ${visit.status.replace('_', ' ')} cannot be marked ${input.action.replace('_', ' ')}.`,
        );
      }
      if (check.stopOpenEntry) {
        await tx
          .update(timeEntries)
          .set({
            endedAt: sql`greatest(${timeEntries.startedAt}, ${occurred.toISOString()}::timestamptz)`,
          })
          .where(
            and(
              eq(timeEntries.organizationId, org),
              eq(timeEntries.userId, tenant.userId),
              isNull(timeEntries.endedAt),
            ),
          );
      }
      if (check.startEntry) {
        await tx.insert(timeEntries).values({
          organizationId: org,
          visitId,
          userId: tenant.userId,
          kind: check.startEntry,
          startedAt: occurred,
        });
      }
      await tx
        .update(jobVisits)
        .set({
          status: check.to,
          statusChangedAt: sql`now()`,
          version: sql`${jobVisits.version} + 1`,
        })
        .where(and(eq(jobVisits.organizationId, org), eq(jobVisits.id, visitId)));
      await tx
        .update(visitAssignments)
        .set({ status: input.action === 'complete' ? 'completed' : 'started' })
        .where(
          and(
            eq(visitAssignments.organizationId, org),
            eq(visitAssignments.visitId, visitId),
            eq(visitAssignments.userId, tenant.userId),
            ne(visitAssignments.status, 'removed'),
          ),
        );
      const audit = (action: string, metadata: Record<string, unknown>) =>
        recordAuditEvent(tx, {
          organizationId: org,
          actor: { type: 'user', userId: tenant.userId },
          action,
          entityType: 'job',
          entityId: job.id,
          request: currentRequestContext(),
          metadata: { customerId: job.customerId, number: job.number, ...metadata },
        });
      // Work under way puts a booked job in progress (PRD 7.3); completing the job is separate.
      if (job.status === 'scheduled' && input.action !== 'en_route') {
        await tx
          .update(jobs)
          .set({
            status: 'in_progress',
            statusChangedAt: sql`now()`,
            version: sql`${jobs.version} + 1`,
          })
          .where(and(eq(jobs.organizationId, org), eq(jobs.id, job.id)));
        await audit('job.status_changed', {
          from: 'scheduled',
          to: 'in_progress',
          automatic: true,
        });
      }
      await tx.insert(fieldOperations).values({
        organizationId: org,
        operationId: input.operationId,
        userId: tenant.userId,
        kind: 'visit_action',
        visitId,
        result: { action: input.action, from: visit.status, to: check.to },
        occurredAt: occurred,
      });
      await audit(AUDIT_ACTION[input.action], {
        visitId,
        from: visit.status,
        to: check.to,
        occurredAt: occurred.toISOString(),
        operationId: input.operationId,
      });
      return { visit: await this.detail(tx, tenant, visitId), replayed: false };
    });
  }

  note(tenant: TenantContext, visitId: string, input: FieldNoteInput): Promise<FieldNoteResult> {
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const start = await this.begin(tx, tenant, visitId, { ...input, kind: 'visit_note' });
      if (start.replayed) return { comment: null, replayed: true };
      if (!tenant.permissions.has('job.execute_assigned')) {
        throw new ApiError(403, 'forbidden', 'Your role cannot add notes to visits.');
      }
      const [project] = await tx
        .select({ id: workProjects.id })
        .from(workProjects)
        .where(and(eq(workProjects.organizationId, org), eq(workProjects.jobId, start.job.id)));
      if (!project) {
        throw new ApiError(409, 'no_project', 'This job has no project to keep notes in.');
      }
      const comment = await this.projects.commentIn(tx, tenant, project.id, {
        body: input.body,
        mediaId: null,
        anchor: null,
      });
      await tx.insert(fieldOperations).values({
        organizationId: org,
        operationId: input.operationId,
        userId: tenant.userId,
        kind: 'visit_note',
        visitId,
        result: { commentId: comment.id },
        occurredAt: start.occurred,
      });
      return { comment, replayed: false };
    });
  }

  /** A run reachable from this visit: its own or the job-wide ones. */
  private async visitRun(
    tx: Transaction,
    org: string,
    jobId: string,
    visitId: string,
    runId: string,
  ) {
    const run = await lockRun(tx, org, runId);
    if (run.jobId !== jobId || (run.visitId !== null && run.visitId !== visitId)) {
      throw runNotFound();
    }
    return run;
  }

  checklistAnswer(
    tenant: TenantContext,
    visitId: string,
    input: FieldChecklistAnswerInput,
  ): Promise<FieldChecklistResult> {
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const start = await this.begin(tx, tenant, visitId, { ...input, kind: 'visit_checklist' });
      if (start.replayed) {
        return { run: await loadRun(tx, org, input.runId), replayed: true };
      }
      if (!tenant.permissions.has('job.execute_assigned')) {
        throw new ApiError(403, 'forbidden', 'Your role cannot answer checklists.');
      }
      const run = await this.visitRun(tx, org, start.job.id, visitId, input.runId);
      await applyAnswer(tx, tenant, run, input, start.occurred);
      await tx.insert(fieldOperations).values({
        organizationId: org,
        operationId: input.operationId,
        userId: tenant.userId,
        kind: 'visit_checklist',
        visitId,
        result: { runId: run.id, fieldKey: input.fieldKey },
        occurredAt: start.occurred,
      });
      return { run: await loadRun(tx, org, run.id), replayed: false };
    });
  }

  checklistSubmit(
    tenant: TenantContext,
    visitId: string,
    input: FieldChecklistSubmitInput,
  ): Promise<FieldChecklistResult> {
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const start = await this.begin(tx, tenant, visitId, { ...input, kind: 'visit_checklist' });
      if (start.replayed) {
        return { run: await loadRun(tx, org, input.runId), replayed: true };
      }
      if (!tenant.permissions.has('job.execute_assigned')) {
        throw new ApiError(403, 'forbidden', 'Your role cannot submit checklists.');
      }
      const run = await this.visitRun(tx, org, start.job.id, visitId, input.runId);
      await submitRun(tx, tenant, run);
      await tx.insert(fieldOperations).values({
        organizationId: org,
        operationId: input.operationId,
        userId: tenant.userId,
        kind: 'visit_checklist',
        visitId,
        result: { runId: run.id, submitted: true },
        occurredAt: start.occurred,
      });
      return { run: await loadRun(tx, org, run.id), replayed: false };
    });
  }

  signature(
    tenant: TenantContext,
    visitId: string,
    input: FieldSignatureInput,
  ): Promise<FieldSignatureResult> {
    return this.tx(tenant, async (tx) => {
      const org = tenant.organizationId;
      const start = await this.begin(tx, tenant, visitId, { ...input, kind: 'visit_signature' });
      if (start.replayed) {
        const [previous] = await tx
          .select({ result: fieldOperations.result })
          .from(fieldOperations)
          .where(
            and(
              eq(fieldOperations.organizationId, org),
              eq(fieldOperations.operationId, input.operationId),
            ),
          );
        return { signatureId: String(previous!.result.signatureId), replayed: true };
      }
      if (!tenant.permissions.has('job.execute_assigned')) {
        throw new ApiError(403, 'forbidden', 'Your role cannot collect signatures.');
      }
      const [project] = await tx
        .select({ id: workProjects.id })
        .from(workProjects)
        .where(and(eq(workProjects.organizationId, org), eq(workProjects.jobId, start.job.id)));
      if (!project) throw new ApiError(409, 'no_project', 'This job has no project.');
      const signatureId = await insertSignature(
        tx,
        tenant,
        { jobId: start.job.id, projectId: project.id, visitId },
        input,
        start.occurred,
      );
      await tx.insert(fieldOperations).values({
        organizationId: org,
        operationId: input.operationId,
        userId: tenant.userId,
        kind: 'visit_signature',
        visitId,
        result: { signatureId },
        occurredAt: start.occurred,
      });
      return { signatureId, replayed: false };
    });
  }
}

type Row = {
  visit: typeof jobVisits.$inferSelect;
  job: typeof jobs.$inferSelect;
  customer: { name: string };
  location: typeof serviceLocations.$inferSelect;
};

function summary(
  r: Row,
  team: { visitId: string; userId: string; name: string }[],
): Omit<FieldVisitSummary, 'actions'> {
  return {
    id: r.visit.id,
    status: r.visit.status,
    startAt: r.visit.startAt?.toISOString() ?? null,
    endAt: r.visit.endAt?.toISOString() ?? null,
    timezone: r.visit.timezone,
    job: { id: r.job.id, number: r.job.number, title: r.job.title, priority: r.job.priority },
    customer: { name: r.customer.name },
    location: {
      label: [r.location.name, r.location.line1, r.location.city].filter(Boolean).join(', '),
    },
    team: team
      .filter((t) => t.visitId === r.visit.id)
      .map((t) => ({ userId: t.userId, name: t.name })),
    version: r.visit.version,
  };
}
