import { createHash } from 'node:crypto';
import type { ChecklistRun, CompletionBlocker, Signature } from '@fsm/contracts';
import {
  checkAnswerValue,
  checklistProgress,
  describeBlocker,
  isOverridable,
  missingRequired,
  type ChecklistAnswer,
  type ChecklistField,
  type CompletionBlocker as DomainBlocker,
} from '@fsm/domain';
import {
  and,
  asc,
  checklistResponses,
  checklistRuns,
  checklistTemplateVersions,
  eq,
  inArray,
  isNull,
  jobVisits,
  mediaAssets,
  ne,
  or,
  recordAuditEvent,
  signatures,
  sql,
  type SQL,
  type Transaction,
} from '@fsm/database';
import { ApiError, RequestValidationError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';

/**
 * Checklist, signature and completion rules shared by the office API and the field API, so a
 * run behaves the same whichever side answers it (JOB-004/005, VIS-016, TEC-005).
 */

export const runNotFound = () => new ApiError(404, 'checklist_not_found', 'Checklist not found.');

type RunRow = typeof checklistRuns.$inferSelect;

/** Runs on a job (or a subset), with their version's fields and the current answers. */
export async function loadRuns(
  tx: Transaction,
  organizationId: string,
  where: SQL | undefined,
): Promise<ChecklistRun[]> {
  const rows = await tx
    .select({
      run: checklistRuns,
      version: {
        id: checklistTemplateVersions.id,
        templateId: checklistTemplateVersions.templateId,
        number: checklistTemplateVersions.number,
        name: checklistTemplateVersions.name,
        fields: checklistTemplateVersions.fields,
      },
      submittedByName: sql<
        string | null
      >`(select u.name from users u where u.id = "checklist_runs"."submitted_by_user_id")`,
    })
    .from(checklistRuns)
    .innerJoin(
      checklistTemplateVersions,
      and(
        eq(checklistTemplateVersions.organizationId, checklistRuns.organizationId),
        eq(checklistTemplateVersions.id, checklistRuns.templateVersionId),
      ),
    )
    .where(and(eq(checklistRuns.organizationId, organizationId), where))
    .orderBy(asc(checklistRuns.createdAt), asc(checklistRuns.id));
  if (rows.length === 0) return [];
  const responses = await tx
    .select({
      response: checklistResponses,
      answeredByName: sql<
        string | null
      >`(select u.name from users u where u.id = "checklist_responses"."answered_by_user_id")`,
      exceptionByName: sql<
        string | null
      >`(select u.name from users u where u.id = "checklist_responses"."exception_by_user_id")`,
    })
    .from(checklistResponses)
    .where(
      and(
        eq(checklistResponses.organizationId, organizationId),
        inArray(
          checklistResponses.runId,
          rows.map((r) => r.run.id),
        ),
      ),
    );
  return rows.map(({ run, version, submittedByName }) => {
    const fields = version.fields as unknown as ChecklistField[];
    const mine = responses.filter((r) => r.response.runId === run.id);
    const answers = answerMap(mine.map((r) => r.response));
    return {
      id: run.id,
      jobId: run.jobId,
      visitId: run.visitId,
      projectId: run.projectId,
      template: {
        id: version.templateId,
        versionId: version.id,
        number: version.number,
        name: version.name,
      },
      fields,
      required: run.required,
      status: run.status,
      responses: mine.map(({ response: r, answeredByName, exceptionByName }) => ({
        fieldKey: r.fieldKey,
        value: (r.value ?? null) as ChecklistRun['responses'][number]['value'],
        mediaIds: r.mediaIds,
        exceptionReason: r.exceptionReason,
        exceptionBy: r.exceptionByUserId
          ? { id: r.exceptionByUserId, name: exceptionByName ?? '' }
          : null,
        answeredBy: r.answeredByUserId
          ? { id: r.answeredByUserId, name: answeredByName ?? '' }
          : null,
        answeredAt: r.answeredAt.toISOString(),
        version: r.version,
      })),
      progress: checklistProgress(fields, answers),
      missing: missingRequired(fields, answers).map((f) => f.label),
      submittedAt: run.submittedAt?.toISOString() ?? null,
      submittedBy: run.submittedByUserId
        ? { id: run.submittedByUserId, name: submittedByName ?? '' }
        : null,
      cancelledAt: run.cancelledAt?.toISOString() ?? null,
      cancelReason: run.cancelReason,
      createdAt: run.createdAt.toISOString(),
      version: run.version,
    };
  });
}

function answerMap(rows: (typeof checklistResponses.$inferSelect)[]) {
  return new Map<string, ChecklistAnswer>(
    rows.map((r) => [
      r.fieldKey,
      { value: r.value, mediaIds: r.mediaIds, exceptionReason: r.exceptionReason },
    ]),
  );
}

export async function loadRun(tx: Transaction, organizationId: string, runId: string) {
  const [run] = await loadRuns(tx, organizationId, eq(checklistRuns.id, runId));
  if (!run) throw runNotFound();
  return run;
}

/** Locks a run for a change; the caller has already checked access to its job. */
export async function lockRun(tx: Transaction, organizationId: string, runId: string) {
  const [run] = await tx
    .select()
    .from(checklistRuns)
    .where(and(eq(checklistRuns.organizationId, organizationId), eq(checklistRuns.id, runId)))
    .for('update');
  if (!run) throw runNotFound();
  return run;
}

async function runFields(tx: Transaction, run: RunRow) {
  const [version] = await tx
    .select({ fields: checklistTemplateVersions.fields, name: checklistTemplateVersions.name })
    .from(checklistTemplateVersions)
    .where(
      and(
        eq(checklistTemplateVersions.organizationId, run.organizationId),
        eq(checklistTemplateVersions.id, run.templateVersionId),
      ),
    );
  return { fields: version!.fields as unknown as ChecklistField[], name: version!.name };
}

function assertOpen(run: RunRow) {
  if (run.status !== 'open') {
    throw new ApiError(
      409,
      'checklist_closed',
      run.status === 'submitted'
        ? 'This checklist is submitted. Reopen it to make changes.'
        : 'This checklist was cancelled.',
    );
  }
}

export async function auditRun(
  tx: Transaction,
  tenant: TenantContext,
  run: RunRow,
  action: string,
  metadata: Record<string, unknown>,
) {
  await recordAuditEvent(tx, {
    organizationId: tenant.organizationId,
    actor: { type: 'user', userId: tenant.userId },
    action,
    entityType: 'job',
    entityId: run.jobId,
    request: currentRequestContext(),
    metadata: { runId: run.id, visitId: run.visitId, ...metadata },
  });
}

/** Records one answer (value and/or photo evidence), replacing the previous one; audited. */
export async function applyAnswer(
  tx: Transaction,
  tenant: TenantContext,
  run: RunRow,
  input: { fieldKey: string; value: unknown; mediaIds: string[] },
  answeredAt: Date,
  path = 'body',
) {
  assertOpen(run);
  const { fields } = await runFields(tx, run);
  const field = fields.find((f) => f.key === input.fieldKey);
  if (!field || field.type === 'instruction') {
    throw new RequestValidationError([
      { path: `${path}.fieldKey`, code: 'unknown_field', message: 'No such question' },
    ]);
  }
  const problem = checkAnswerValue(field, input.value);
  if (problem) {
    throw new RequestValidationError([
      { path: `${path}.value`, code: 'invalid_answer', message: problem },
    ]);
  }
  const mediaIds = [...new Set(input.mediaIds)];
  if (mediaIds.length > 0) {
    if (field.type !== 'photo') {
      throw new RequestValidationError([
        { path: `${path}.mediaIds`, code: 'no_evidence', message: 'This question takes no photos' },
      ]);
    }
    const found = await tx
      .select({ id: mediaAssets.id })
      .from(mediaAssets)
      .where(
        and(
          eq(mediaAssets.organizationId, run.organizationId),
          eq(mediaAssets.projectId, run.projectId),
          inArray(mediaAssets.id, mediaIds),
          isNull(mediaAssets.archivedAt),
          ne(mediaAssets.status, 'failed'),
        ),
      );
    if (found.length !== mediaIds.length) {
      throw new RequestValidationError([
        {
          path: `${path}.mediaIds`,
          code: 'unknown_media',
          message: 'Evidence must be photos of this job that are not archived or failed',
        },
      ]);
    }
  }
  const value = input.value === undefined || input.value === null ? null : input.value;
  await tx
    .insert(checklistResponses)
    .values({
      organizationId: run.organizationId,
      runId: run.id,
      fieldKey: field.key,
      value,
      mediaIds,
      answeredByUserId: tenant.userId,
      answeredAt,
    })
    .onConflictDoUpdate({
      target: [
        checklistResponses.organizationId,
        checklistResponses.runId,
        checklistResponses.fieldKey,
      ],
      set: {
        value,
        mediaIds,
        answeredByUserId: tenant.userId,
        answeredAt,
        version: sql`${checklistResponses.version} + 1`,
      },
    });
  await tx
    .update(checklistRuns)
    .set({ version: sql`${checklistRuns.version} + 1` })
    .where(and(eq(checklistRuns.organizationId, run.organizationId), eq(checklistRuns.id, run.id)));
  await auditRun(tx, tenant, run, 'checklist.answered', {
    fieldKey: field.key,
    label: field.label,
    photos: mediaIds.length,
  });
}

/** Accepts a required field as not done, with a reason (audited exception, JOB-005). */
export async function applyException(
  tx: Transaction,
  tenant: TenantContext,
  run: RunRow,
  input: { fieldKey: string; reason: string },
) {
  assertOpen(run);
  const { fields } = await runFields(tx, run);
  const field = fields.find((f) => f.key === input.fieldKey);
  if (!field || field.type === 'instruction') {
    throw new RequestValidationError([
      { path: 'body.fieldKey', code: 'unknown_field', message: 'No such question' },
    ]);
  }
  await tx
    .insert(checklistResponses)
    .values({
      organizationId: run.organizationId,
      runId: run.id,
      fieldKey: field.key,
      exceptionReason: input.reason,
      exceptionByUserId: tenant.userId,
      answeredAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [
        checklistResponses.organizationId,
        checklistResponses.runId,
        checklistResponses.fieldKey,
      ],
      set: {
        exceptionReason: input.reason,
        exceptionByUserId: tenant.userId,
        version: sql`${checklistResponses.version} + 1`,
      },
    });
  await tx
    .update(checklistRuns)
    .set({ version: sql`${checklistRuns.version} + 1` })
    .where(and(eq(checklistRuns.organizationId, run.organizationId), eq(checklistRuns.id, run.id)));
  await auditRun(tx, tenant, run, 'checklist.exception_recorded', {
    fieldKey: field.key,
    label: field.label,
    reason: input.reason,
  });
}

/** Submits a run once every required field is satisfied. */
export async function submitRun(tx: Transaction, tenant: TenantContext, run: RunRow) {
  assertOpen(run);
  const { fields, name } = await runFields(tx, run);
  const responses = await tx
    .select()
    .from(checklistResponses)
    .where(
      and(
        eq(checklistResponses.organizationId, run.organizationId),
        eq(checklistResponses.runId, run.id),
      ),
    );
  const missing = missingRequired(fields, answerMap(responses));
  if (missing.length > 0) {
    throw new ApiError(
      409,
      'checklist_incomplete',
      `Still needed: ${missing.map((f) => f.label).join(', ')}.`,
      { missing: missing.map((f) => ({ fieldKey: f.key, label: f.label })) },
    );
  }
  await tx
    .update(checklistRuns)
    .set({
      status: 'submitted',
      submittedAt: new Date(),
      submittedByUserId: tenant.userId,
      version: sql`${checklistRuns.version} + 1`,
    })
    .where(and(eq(checklistRuns.organizationId, run.organizationId), eq(checklistRuns.id, run.id)));
  const exceptions = responses.filter((r) => r.exceptionReason).map((r) => r.fieldKey);
  await auditRun(tx, tenant, run, 'checklist.submitted', { name, exceptions });
}

async function requiredRunBlockers(tx: Transaction, organizationId: string, where: SQL) {
  const runs = await loadRuns(
    tx,
    organizationId,
    and(where, eq(checklistRuns.required, true), eq(checklistRuns.status, 'open')),
  );
  return runs.map((r): DomainBlocker => ({
    kind: 'checklist',
    runId: r.id,
    name: r.template.name,
    missing: r.missing,
  }));
}

/** What stops a visit from being completed: its own required checklists. */
export function visitBlockers(tx: Transaction, organizationId: string, visitId: string) {
  return requiredRunBlockers(tx, organizationId, eq(checklistRuns.visitId, visitId));
}

const OPEN_VISIT_STATUSES = [
  'unscheduled',
  'scheduled',
  'dispatched',
  'en_route',
  'on_site',
  'in_progress',
] as const;

/** Everything that stops the job from being completed (JOB-005). */
export async function jobBlockers(
  tx: Transaction,
  organizationId: string,
  job: { id: string; signatureRequired: boolean },
): Promise<DomainBlocker[]> {
  const blockers = await requiredRunBlockers(tx, organizationId, eq(checklistRuns.jobId, job.id));
  if (job.signatureRequired) {
    const [signed] = await tx
      .select({ id: signatures.id })
      .from(signatures)
      .where(and(eq(signatures.organizationId, organizationId), eq(signatures.jobId, job.id)))
      .limit(1);
    if (!signed) blockers.push({ kind: 'signature' });
  }
  const [open] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(jobVisits)
    .where(
      and(
        eq(jobVisits.organizationId, organizationId),
        eq(jobVisits.jobId, job.id),
        inArray(jobVisits.status, [...OPEN_VISIT_STATUSES]),
      ),
    );
  if (open!.count > 0) blockers.push({ kind: 'visits_open', count: open!.count });
  return blockers;
}

export function presentBlockers(blockers: DomainBlocker[]): CompletionBlocker[] {
  return blockers.map((b) => ({
    kind: b.kind,
    message: describeBlocker(b),
    overridable: isOverridable(b),
    runId: b.kind === 'checklist' ? b.runId : null,
  }));
}

export function completionBlocked(blockers: DomainBlocker[], subject: 'visit' | 'job') {
  return new ApiError(
    409,
    'completion_blocked',
    `This ${subject} cannot be completed yet: ${blockers.map(describeBlocker).join('; ')}.`,
    { blockers: presentBlockers(blockers) },
  );
}

/** Runs shown on a visit: its own and the job-wide ones. */
export function visitRunsFilter(jobId: string, visitId: string) {
  return and(
    eq(checklistRuns.jobId, jobId),
    or(eq(checklistRuns.visitId, visitId), isNull(checklistRuns.visitId)),
    ne(checklistRuns.status, 'cancelled'),
  );
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Stores a signature as evidence (TEC-005); the image must be a PNG of sensible size. */
export async function insertSignature(
  tx: Transaction,
  tenant: TenantContext,
  target: { jobId: string; projectId: string; visitId: string | null },
  input: {
    signerName: string;
    signerRole: Signature['signerRole'];
    purpose: string;
    statement: string;
    imagePng: string;
  },
  signedAt: Date,
  path = 'body',
) {
  const image = Buffer.from(input.imagePng, 'base64');
  if (image.length < 64 || image.length > 300_000 || !image.subarray(0, 8).equals(PNG_MAGIC)) {
    throw new RequestValidationError([
      { path: `${path}.imagePng`, code: 'invalid_image', message: 'Send the signature as a PNG' },
    ]);
  }
  const sha = createHash('sha256').update(image).digest('hex');
  const [row] = await tx
    .insert(signatures)
    .values({
      organizationId: tenant.organizationId,
      projectId: target.projectId,
      jobId: target.jobId,
      visitId: target.visitId,
      signerName: input.signerName,
      signerRole: input.signerRole,
      purpose: input.purpose,
      statement: input.statement,
      imagePng: image,
      imageSha256: sha,
      signedAt,
      capturedByUserId: tenant.userId,
    })
    .returning({ id: signatures.id });
  await recordAuditEvent(tx, {
    organizationId: tenant.organizationId,
    actor: { type: 'user', userId: tenant.userId },
    action: 'signature.captured',
    entityType: 'job',
    entityId: target.jobId,
    request: currentRequestContext(),
    metadata: {
      signatureId: row!.id,
      visitId: target.visitId,
      signerRole: input.signerRole,
      purpose: input.purpose,
      imageSha256: sha,
    },
  });
  return row!.id;
}

export async function loadSignatures(
  tx: Transaction,
  organizationId: string,
  jobId: string,
): Promise<Signature[]> {
  const rows = await tx
    .select({
      s: signatures,
      capturedByName: sql<
        string | null
      >`(select u.name from users u where u.id = "signatures"."captured_by_user_id")`,
    })
    .from(signatures)
    .where(and(eq(signatures.organizationId, organizationId), eq(signatures.jobId, jobId)))
    .orderBy(asc(signatures.signedAt));
  return rows.map(({ s, capturedByName }) => ({
    id: s.id,
    jobId: s.jobId,
    visitId: s.visitId,
    signerName: s.signerName,
    signerRole: s.signerRole,
    purpose: s.purpose,
    statement: s.statement,
    image: `data:image/png;base64,${s.imagePng.toString('base64')}`,
    imageSha256: s.imageSha256,
    signedAt: s.signedAt.toISOString(),
    capturedBy: s.capturedByUserId ? { id: s.capturedByUserId, name: capturedByName ?? '' } : null,
    createdAt: s.createdAt.toISOString(),
  }));
}
