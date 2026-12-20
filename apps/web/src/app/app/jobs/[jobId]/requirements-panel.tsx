'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type {
  ChecklistRun,
  ChecklistTemplateSummary,
  CompletionStatus,
  Job,
  Signature,
} from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { useDisplayFormat } from '@/components/display-format';
import { PdfDownload } from '@/components/pdf-download';
import { ReasonDialog } from '@/components/reason-dialog';
import { Field, Select } from '@/components/form';
import { primaryButton, secondaryButton } from '@/components/ui';
import { sendJson } from '@/lib/client-api';

const ROLE_LABELS: Record<Signature['signerRole'], string> = {
  customer: 'Customer',
  site_contact: 'Site contact',
  other: 'Other',
};

type Asking =
  | { kind: 'exception'; run: ChecklistRun; fieldKey: string; label: string }
  | { kind: 'reopen' | 'cancel'; run: ChecklistRun }
  | { kind: 'override' };

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.join(', ');
  return String(value);
}

/**
 * JOB-004/005, VIS-015/016, TEC-005: checklists on the job, captured signatures and what still
 * blocks completion, with completion (or an audited override) from the office.
 */
export function RequirementsPanel({
  organizationId,
  job,
  runs,
  templates,
  signatures,
  completion,
  canManage,
  canException,
}: {
  organizationId: string;
  job: Job;
  runs: ChecklistRun[];
  templates: ChecklistTemplateSummary[];
  signatures: Signature[];
  completion: CompletionStatus;
  canManage: boolean;
  /** `job.complete_override`: record an exception in place of a required answer. */
  canException: boolean;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<Asking | null>(null);
  const dates = useDisplayFormat();
  const fmt = (iso: string) => dates.dateTime(iso);
  const visitLabel = (visitId: string | null) => {
    if (!visitId) return 'Whole job';
    const index = job.visits.findIndex((v) => v.id === visitId);
    const visit = job.visits[index];
    return visit?.startAt ? `Visit ${index + 1} · ${fmt(visit.startAt)}` : `Visit ${index + 1}`;
  };

  async function post(path: string, body: unknown, done: string): Promise<boolean> {
    setBusy(true);
    const result = await sendJson(path, body, { organizationId });
    setBusy(false);
    setAsking(null);
    if (result.ok) {
      toast(done);
      router.refresh();
      return true;
    }
    toast(result.problem.detail ?? 'Nothing was changed.', 'error');
    if (result.status === 409) router.refresh();
    return false;
  }

  function start(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const visitId = String(data.get('checklist-visit') ?? '');
    void post(
      `/api/v1/jobs/${job.id}/checklists`,
      {
        templateId: String(data.get('checklist-template')),
        visitId: visitId || null,
        required: data.get('checklist-required') === 'on',
      },
      'Checklist added.',
    );
  }

  function onReason(reason: string) {
    if (!asking) return;
    if (asking.kind === 'exception') {
      void post(
        `/api/v1/checklist-runs/${asking.run.id}/exceptions`,
        { fieldKey: asking.fieldKey, reason },
        'Exception recorded.',
      );
    } else if (asking.kind === 'override') {
      void post(
        `/api/v1/jobs/${job.id}/complete`,
        { version: job.version, override: { reason } },
        `${job.number} completed with an override.`,
      );
    } else {
      void post(
        `/api/v1/checklist-runs/${asking.run.id}/${asking.kind}`,
        { reason, version: asking.run.version },
        asking.kind === 'reopen' ? 'Checklist reopened.' : 'Checklist cancelled.',
      );
    }
  }

  const openVisits = job.visits.filter((v) => v.status !== 'cancelled' && v.status !== 'completed');
  const completed = job.status === 'completed';

  return (
    <>
      <section
        aria-labelledby="checklists-heading"
        className="grid gap-3 rounded-lg border border-border bg-surface p-4"
      >
        <h2 id="checklists-heading" className="text-title-sm font-semibold">
          Checklists
        </h2>
        {runs.length === 0 ? (
          <p className="text-body text-secondary">No checklists on this job.</p>
        ) : null}
        {runs.map((run) => {
          const byKey = new Map(run.responses.map((r) => [r.fieldKey, r]));
          return (
            <article
              key={run.id}
              aria-label={`Checklist ${run.template.name}`}
              data-testid="checklist-run"
              className="grid gap-2 rounded-md border border-border p-3"
            >
              <header className="flex flex-wrap items-baseline gap-2">
                <h3 className="font-semibold">{run.template.name}</h3>
                <span className="text-caption text-secondary">
                  {visitLabel(run.visitId)} · version {run.template.number} ·{' '}
                  {run.required ? 'required' : 'optional'}
                </span>
                <span className="ml-auto text-label" data-testid="checklist-status">
                  {run.status === 'submitted'
                    ? `Submitted${run.submittedAt ? ` ${fmt(run.submittedAt)}` : ''}`
                    : run.status === 'cancelled'
                      ? 'Cancelled'
                      : `${run.progress.done} of ${run.progress.total} done`}
                </span>
              </header>
              {run.cancelReason ? (
                <p className="text-label text-secondary">Cancelled: {run.cancelReason}</p>
              ) : null}
              <ul className="grid gap-1 text-label">
                {run.fields
                  .filter((f) => f.type !== 'instruction')
                  .map((f) => {
                    const r = byKey.get(f.key);
                    const answered =
                      r && (r.mediaIds.length > 0 || (r.value !== null && r.value !== ''));
                    return (
                      <li key={f.key} className="flex flex-wrap items-baseline gap-2">
                        <span className="font-medium">
                          {f.label}
                          {f.required ? ' *' : ''}
                        </span>
                        {answered ? (
                          <span>
                            {formatValue(r.value)}
                            {r.mediaIds.length > 0
                              ? ` ${r.mediaIds.length} ${r.mediaIds.length === 1 ? 'photo' : 'photos'}`
                              : ''}
                          </span>
                        ) : null}
                        {r?.exceptionReason ? (
                          <span className="text-warning">
                            Exception: {r.exceptionReason}
                            {r.exceptionBy ? ` (${r.exceptionBy.name})` : ''}
                          </span>
                        ) : null}
                        {!answered && !r?.exceptionReason ? (
                          <span className="text-secondary">Not answered</span>
                        ) : null}
                        {canException &&
                        run.status === 'open' &&
                        f.required &&
                        !answered &&
                        !r?.exceptionReason ? (
                          <button
                            type="button"
                            className="inline-flex min-h-6 items-center text-label text-brand underline"
                            onClick={() =>
                              setAsking({
                                kind: 'exception',
                                run,
                                fieldKey: f.key,
                                label: f.label,
                              })
                            }
                          >
                            Record exception
                            <span className="sr-only"> for {f.label}</span>
                          </button>
                        ) : null}
                      </li>
                    );
                  })}
              </ul>
              {canManage && !completed ? (
                <div className="flex flex-wrap gap-2">
                  {run.status === 'open' ? (
                    <>
                      <button
                        type="button"
                        className={secondaryButton}
                        disabled={busy || run.missing.length > 0}
                        title={
                          run.missing.length > 0
                            ? `Still needed: ${run.missing.join(', ')}`
                            : undefined
                        }
                        onClick={() =>
                          void post(
                            `/api/v1/checklist-runs/${run.id}/submit`,
                            { version: run.version },
                            'Checklist submitted.',
                          )
                        }
                      >
                        Submit checklist
                      </button>
                      <button
                        type="button"
                        className={`${secondaryButton} text-danger`}
                        disabled={busy}
                        onClick={() => setAsking({ kind: 'cancel', run })}
                      >
                        Cancel checklist
                      </button>
                    </>
                  ) : null}
                  {run.status === 'submitted' ? (
                    <button
                      type="button"
                      className={secondaryButton}
                      disabled={busy}
                      onClick={() => setAsking({ kind: 'reopen', run })}
                    >
                      Reopen
                    </button>
                  ) : null}
                </div>
              ) : null}
              <div className="flex justify-end">
                <PdfDownload
                  path={`/api/v1/checklist-runs/${run.id}/pdf`}
                  organizationId={organizationId}
                  label="Download checklist PDF"
                />
              </div>
            </article>
          );
        })}
        {canManage && !completed && job.status !== 'cancelled' ? (
          templates.length === 0 ? (
            <p className="text-label text-secondary">
              Publish a checklist in Settings to add it to jobs.
            </p>
          ) : (
            <form
              onSubmit={start}
              className="grid gap-3 border-t border-border pt-3 sm:grid-cols-2"
            >
              <Field id="checklist-template" label="Checklist">
                <Select id="checklist-template" required>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field id="checklist-visit" label="For">
                <Select id="checklist-visit">
                  <option value="">Whole job</option>
                  {openVisits.map((v) => (
                    <option key={v.id} value={v.id}>
                      {visitLabel(v.id)}
                    </option>
                  ))}
                </Select>
              </Field>
              <label className="flex items-center gap-2 text-body">
                <input
                  type="checkbox"
                  name="checklist-required"
                  defaultChecked
                  className="size-4"
                />
                Required to complete
              </label>
              <button
                type="submit"
                className={`${secondaryButton} sm:justify-self-end`}
                disabled={busy}
              >
                Add checklist
              </button>
            </form>
          )
        ) : null}
      </section>

      <section
        aria-labelledby="signatures-heading"
        className="grid gap-3 rounded-lg border border-border bg-surface p-4"
      >
        <h2 id="signatures-heading" className="text-title-sm font-semibold">
          Signatures
        </h2>
        {job.signatureRequired ? (
          <p className="text-label text-secondary">A signature is needed to complete this job.</p>
        ) : null}
        {signatures.length === 0 ? (
          <p className="text-body text-secondary">No signatures captured.</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {signatures.map((s) => (
              <li
                key={s.id}
                data-testid="signature"
                className="rounded-md border border-border p-3"
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- data URL from the API */}
                <img
                  src={s.image}
                  alt={`Signature of ${s.signerName}`}
                  className="mb-2 h-24 w-full rounded bg-white object-contain"
                />
                <p className="font-medium">
                  {s.signerName} · {ROLE_LABELS[s.signerRole]}
                </p>
                <p className="text-label text-secondary">
                  {s.purpose} · {fmt(s.signedAt)}
                  {s.capturedBy ? ` · captured by ${s.capturedBy.name}` : ''}
                </p>
                {s.statement ? (
                  <p className="text-caption text-secondary">“{s.statement}”</p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      {!completed && job.status !== 'cancelled' ? (
        <section
          aria-labelledby="completion-heading"
          className="grid gap-3 rounded-lg border border-border bg-surface p-4"
        >
          <h2 id="completion-heading" className="text-title-sm font-semibold">
            Completion
          </h2>
          {completion.blockers.length === 0 ? (
            <p className="text-body text-secondary">Nothing is blocking completion.</p>
          ) : (
            <>
              <p className="text-body text-secondary">Before this job can be completed:</p>
              <ul aria-label="Blocking completion" className="grid list-disc gap-1 pl-5 text-body">
                {completion.blockers.map((b, i) => (
                  <li key={`${b.kind}-${b.runId ?? i}`} data-testid="completion-blocker">
                    {b.message}
                    {b.overridable ? (
                      <span className="text-caption text-secondary">
                        {' '}
                        (can be overridden with a reason)
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="flex flex-wrap gap-2">
            {completion.canComplete ? (
              <button
                type="button"
                className={primaryButton}
                disabled={busy}
                onClick={() =>
                  void post(
                    `/api/v1/jobs/${job.id}/complete`,
                    { version: job.version },
                    `${job.number} completed.`,
                  )
                }
              >
                Complete job
              </button>
            ) : null}
            {!completion.canComplete && completion.canOverride && completion.blockers.length > 0 ? (
              <button
                type="button"
                className={secondaryButton}
                disabled={busy}
                onClick={() => setAsking({ kind: 'override' })}
              >
                Complete with override…
              </button>
            ) : null}
          </div>
        </section>
      ) : null}

      {asking ? (
        <ReasonDialog
          title={
            asking.kind === 'exception'
              ? `Exception for “${asking.label}”`
              : asking.kind === 'override'
                ? `Complete ${job.number} despite missing requirements`
                : asking.kind === 'reopen'
                  ? 'Reopen checklist'
                  : 'Cancel checklist'
          }
          hint={
            asking.kind === 'override'
              ? 'The reason and what was missing are saved in the job’s history.'
              : 'Saved in the job’s history.'
          }
          confirmLabel={
            asking.kind === 'exception'
              ? 'Record exception'
              : asking.kind === 'override'
                ? 'Complete job'
                : asking.kind === 'reopen'
                  ? 'Reopen'
                  : 'Cancel checklist'
          }
          onCancel={() => setAsking(null)}
          onSubmit={onReason}
        />
      ) : null}
    </>
  );
}
