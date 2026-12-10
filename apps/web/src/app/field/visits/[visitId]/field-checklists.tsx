'use client';

import { useState } from 'react';
import { Camera, CloudUpload } from 'lucide-react';
import type { ChecklistRun, FieldVisit } from '@fsm/contracts';
import {
  checkAnswerValue,
  checklistProgress,
  missingRequired,
  type ChecklistAnswer,
  type ChecklistField,
} from '@fsm/domain';
import { enqueue, type QueueItem } from '@/lib/field-queue';
import { primaryButton, secondaryButton } from '@/components/ui';

type Local = { value: unknown; mediaIds: string[] };

export type RunView = {
  run: ChecklistRun;
  answers: Map<string, ChecklistAnswer>;
  missing: ChecklistField[];
  progress: { done: number; total: number };
  /** Submitted on the server, or a submission is waiting to sync. */
  submitted: boolean;
  submitWaiting: boolean;
  answersWaiting: number;
};

/**
 * The visit's checklists as the technician sees them: server answers with this device's
 * queued answers and submissions folded on top, so the view is right before and after sync.
 */
export function useChecklists(visit: FieldVisit, mine: QueueItem[]) {
  const [local, setLocal] = useState<Record<string, Local>>({});
  const live = mine.filter((i) => i.state !== 'failed');
  const views: RunView[] = visit.checklists
    .filter((run) => run.status !== 'cancelled')
    .map((run) => {
      const answers = new Map<string, ChecklistAnswer>(
        run.responses.map((r) => [
          r.fieldKey,
          { value: r.value, mediaIds: r.mediaIds, exceptionReason: r.exceptionReason },
        ]),
      );
      let answersWaiting = 0;
      let submitWaiting = false;
      for (const item of live) {
        if (item.kind !== 'post' || item.body.runId !== run.id) continue;
        if (item.endpoint === 'checklist-submissions') submitWaiting = true;
        if (item.endpoint === 'checklist-responses') {
          answersWaiting++;
          const key = String(item.body.fieldKey);
          answers.set(key, {
            value: item.body.value ?? null,
            mediaIds: (item.body.mediaIds as string[]) ?? [],
            exceptionReason: answers.get(key)?.exceptionReason ?? null,
          });
        }
      }
      for (const [k, v] of Object.entries(local)) {
        const [runId, key] = k.split(':');
        if (runId !== run.id || !key) continue;
        answers.set(key, { ...v, exceptionReason: answers.get(key)?.exceptionReason ?? null });
      }
      const fields = run.fields as ChecklistField[];
      return {
        run,
        answers,
        missing: missingRequired(fields, answers),
        progress: checklistProgress(fields, answers),
        submitted: run.status === 'submitted' || submitWaiting,
        submitWaiting,
        answersWaiting,
      };
    });
  /** Required checklists of this visit that still stop it from being completed. */
  const blocking = views.filter(
    (v) => v.run.required && v.run.visitId === visit.id && !v.submitted,
  );
  return {
    views,
    blocking,
    remember: (runId: string, key: string, answer: Local) =>
      setLocal((l) => ({ ...l, [`${runId}:${key}`]: answer })),
  };
}

function valueText(value: unknown) {
  return value === null || value === undefined ? '' : String(value);
}

export function FieldChecklists({
  visit,
  organizationId,
  state,
  addMedia,
}: {
  visit: FieldVisit;
  organizationId: string;
  state: ReturnType<typeof useChecklists>;
  /** Queues the files as captures of this visit; resolves to their media ids. */
  addMedia: (files: FileList) => Promise<string[]>;
}) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  if (state.views.length === 0) return null;

  async function answer(view: RunView, field: ChecklistField, value: unknown, mediaIds: string[]) {
    const id = `${view.run.id}:${field.key}`;
    const problem = checkAnswerValue(field, value);
    setErrors((e) => ({ ...e, [id]: problem ?? '' }));
    if (problem) return;
    state.remember(view.run.id, field.key, { value, mediaIds });
    await enqueue({
      kind: 'post',
      endpoint: 'checklist-responses',
      id: crypto.randomUUID(),
      organizationId,
      visitId: visit.id,
      label: `${field.label} · ${view.run.template.name} · ${visit.job.number}`,
      occurredAt: new Date().toISOString(),
      body: { runId: view.run.id, fieldKey: field.key, value, mediaIds },
    });
  }

  async function submit(view: RunView) {
    await enqueue({
      kind: 'post',
      endpoint: 'checklist-submissions',
      id: crypto.randomUUID(),
      organizationId,
      visitId: visit.id,
      label: `Submitted ${view.run.template.name} · ${visit.job.number}`,
      occurredAt: new Date().toISOString(),
      body: { runId: view.run.id },
    });
  }

  return (
    <section aria-labelledby="checklists-heading" className="flex flex-col gap-3">
      <h2 id="checklists-heading" className="text-label font-semibold">
        Checklists
      </h2>
      {state.views.map((view) => {
        const { run } = view;
        const readOnly = view.submitted;
        return (
          <article
            key={run.id}
            aria-label={`Checklist ${run.template.name}`}
            className="rounded-md border border-border bg-surface p-3"
          >
            <header className="mb-2">
              <h3 className="text-body font-semibold">{run.template.name}</h3>
              <p className="text-caption text-secondary" data-testid="field-checklist-progress">
                {view.progress.done} of {view.progress.total} done
                {run.required ? ' · required' : ''}
                {view.submitWaiting
                  ? ' · submitted, waiting to sync'
                  : run.status === 'submitted'
                    ? ' · submitted'
                    : view.answersWaiting > 0
                      ? ` · ${view.answersWaiting} waiting to sync`
                      : ''}
              </p>
            </header>
            <ol className="flex flex-col gap-3">
              {(run.fields as ChecklistField[]).map((field) => {
                const id = `cl-${run.id}-${field.key}`;
                const current = view.answers.get(field.key);
                const value = current?.value ?? null;
                const mediaIds = [...(current?.mediaIds ?? [])];
                const error = errors[`${run.id}:${field.key}`];
                const label = `${field.label}${field.required ? ' (required)' : ''}`;
                if (field.type === 'instruction') {
                  return (
                    <li key={field.key} className="rounded-sm bg-surface-muted p-2 text-body">
                      <p className="font-medium">{field.label}</p>
                      {field.help ? <p className="text-caption">{field.help}</p> : null}
                    </li>
                  );
                }
                return (
                  <li key={field.key} className="flex flex-col gap-1">
                    {field.type === 'yes_no' ? (
                      <fieldset>
                        <legend className="text-body font-medium">{label}</legend>
                        <div className="mt-1 grid grid-cols-2 gap-2">
                          {[true, false].map((v) => (
                            <button
                              key={String(v)}
                              type="button"
                              aria-pressed={value === v}
                              disabled={readOnly}
                              onClick={() => void answer(view, field, v, [])}
                              className={`${value === v ? primaryButton : secondaryButton} h-11`}
                            >
                              {v ? 'Yes' : 'No'}
                            </button>
                          ))}
                        </div>
                      </fieldset>
                    ) : field.type === 'single_select' ? (
                      <>
                        <label htmlFor={id} className="text-body font-medium">
                          {label}
                        </label>
                        <select
                          id={id}
                          value={valueText(value)}
                          disabled={readOnly}
                          onChange={(e) => void answer(view, field, e.target.value || null, [])}
                          className="h-11 rounded-md border border-border-strong bg-surface px-2"
                        >
                          <option value="">Choose…</option>
                          {field.options.map((o) => (
                            <option key={o}>{o}</option>
                          ))}
                        </select>
                      </>
                    ) : field.type === 'multi_select' ? (
                      <fieldset>
                        <legend className="text-body font-medium">{label}</legend>
                        {field.options.map((o) => {
                          const chosen = Array.isArray(value) ? (value as string[]) : [];
                          return (
                            <label
                              key={o}
                              className="flex min-h-[var(--fsm-touch-target)] items-center gap-2"
                            >
                              <input
                                type="checkbox"
                                className="size-5"
                                checked={chosen.includes(o)}
                                disabled={readOnly}
                                onChange={(e) => {
                                  const next = e.target.checked
                                    ? [...chosen, o]
                                    : chosen.filter((c) => c !== o);
                                  void answer(view, field, next.length ? next : null, []);
                                }}
                              />
                              {o}
                            </label>
                          );
                        })}
                      </fieldset>
                    ) : field.type === 'photo' ? (
                      <>
                        <p className="text-body font-medium">{label}</p>
                        <p className="text-caption text-secondary" data-testid="evidence-count">
                          {mediaIds.length} of {field.minPhotos}{' '}
                          {field.minPhotos === 1 ? 'photo' : 'photos'}
                        </p>
                        {!readOnly ? (
                          <label className={`${secondaryButton} h-11 cursor-pointer`}>
                            <Camera aria-hidden="true" className="size-4" /> Add photo
                            <input
                              type="file"
                              accept="image/*"
                              capture="environment"
                              multiple
                              className="sr-only"
                              aria-label={`Add photo for ${field.label}`}
                              onChange={(e) => {
                                const files = e.target.files;
                                if (files && files.length > 0) {
                                  void addMedia(files).then((ids) =>
                                    ids.length > 0
                                      ? answer(
                                          view,
                                          field,
                                          null,
                                          [...mediaIds, ...ids].slice(0, 20),
                                        )
                                      : undefined,
                                  );
                                }
                                e.target.value = '';
                              }}
                            />
                          </label>
                        ) : null}
                      </>
                    ) : (
                      <>
                        <label htmlFor={id} className="text-body font-medium">
                          {label}
                        </label>
                        {field.type === 'long_text' ? (
                          <textarea
                            id={id}
                            rows={3}
                            defaultValue={valueText(value)}
                            disabled={readOnly}
                            maxLength={5000}
                            onBlur={(e) => {
                              const v = e.target.value.trim() || null;
                              if (v !== (value ?? null)) void answer(view, field, v, []);
                            }}
                            className="rounded-md border border-border-strong bg-surface p-2"
                          />
                        ) : (
                          <input
                            id={id}
                            type={
                              field.type === 'number'
                                ? 'number'
                                : field.type === 'date'
                                  ? 'date'
                                  : 'text'
                            }
                            inputMode={field.type === 'number' ? 'decimal' : undefined}
                            step="any"
                            defaultValue={valueText(value)}
                            disabled={readOnly}
                            onBlur={(e) => {
                              const raw = e.target.value.trim();
                              const v =
                                raw === '' ? null : field.type === 'number' ? Number(raw) : raw;
                              if (v !== (value ?? null)) void answer(view, field, v, []);
                            }}
                            className="h-11 rounded-md border border-border-strong bg-surface px-2"
                          />
                        )}
                      </>
                    )}
                    {field.help ? (
                      <p className="text-caption text-secondary">{field.help}</p>
                    ) : null}
                    {current?.exceptionReason ? (
                      <p className="text-caption text-warning">
                        Office exception: {current.exceptionReason}
                      </p>
                    ) : null}
                    {error ? (
                      <p role="alert" className="text-caption text-danger">
                        {error}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ol>
            {!view.submitted ? (
              <div className="mt-3">
                {view.missing.length > 0 ? (
                  <p className="mb-2 text-caption text-secondary">
                    Still needed: {view.missing.map((f) => f.label).join(', ')}
                  </p>
                ) : null}
                <button
                  type="button"
                  className={`${primaryButton} h-12 w-full`}
                  disabled={view.missing.length > 0}
                  onClick={() => void submit(view)}
                >
                  Submit checklist
                </button>
              </div>
            ) : view.submitWaiting ? (
              <p className="mt-2 inline-flex items-center gap-1 text-caption text-warning">
                <CloudUpload aria-hidden="true" className="size-3.5" /> Submission waiting to sync
              </p>
            ) : null}
          </article>
        );
      })}
    </section>
  );
}
