'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { JobCustomStatus } from '@fsm/contracts';
import { JOB_STATUSES, type JobStatus } from '@fsm/domain';
import { useFeedback } from '@/components/feedback';
import { primaryButton, secondaryButton } from '@/components/ui';
import { sendJson } from '@/lib/client-api';
import { JOB_STATUS_LABELS } from '../../jobs/status';

const control = 'h-10 rounded-md border border-border-strong bg-surface px-2 text-body';

/** CFG-002: add, rename, archive and restore custom statuses under each fixed job status. */
export function JobStatusManager({
  organizationId,
  statuses,
}: {
  organizationId: string;
  statuses: JobCustomStatus[];
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function add(base: JobStatus, e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const name = String(new FormData(form).get('name') ?? '');
    setBusy(true);
    const r = await sendJson(
      '/api/v1/job-statuses',
      { baseStatus: base, name },
      { organizationId },
    );
    setBusy(false);
    if (r.ok) {
      form.reset();
      toast(`${name.trim()} added.`);
      router.refresh();
    } else toast(r.problem.detail ?? 'Not added.', 'error');
  }

  async function change(s: JobCustomStatus, body: { name?: string; archived?: boolean }) {
    setBusy(true);
    const r = await sendJson(
      `/api/v1/job-statuses/${s.id}`,
      { ...body, version: s.version },
      { method: 'PATCH', organizationId },
    );
    setBusy(false);
    if (r.ok) {
      setRenaming(null);
      toast(
        body.archived === true
          ? `${s.name} archived.`
          : body.archived === false
            ? `${s.name} restored.`
            : 'Renamed.',
      );
      router.refresh();
    } else toast(r.problem.detail ?? 'Not saved.', 'error');
  }

  return (
    <div className="grid gap-6">
      {JOB_STATUSES.map((base) => {
        const list = statuses.filter((s) => s.baseStatus === base);
        return (
          <section
            key={base}
            aria-labelledby={`status-${base}`}
            className="grid gap-2 rounded-lg border border-border bg-surface p-4"
          >
            <h2 id={`status-${base}`} className="text-body font-semibold">
              {JOB_STATUS_LABELS[base]}
            </h2>
            {list.length > 0 ? (
              <ul className="grid gap-1.5">
                {list.map((s) => (
                  <li
                    key={s.id}
                    data-testid="job-custom-status"
                    aria-label={s.name}
                    className="flex flex-wrap items-center justify-between gap-2"
                  >
                    {renaming === s.id ? (
                      <form
                        className="flex flex-wrap items-center gap-2"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void change(s, {
                            name: String(new FormData(e.currentTarget).get('name') ?? ''),
                          });
                        }}
                      >
                        <input
                          name="name"
                          aria-label={`New name for ${s.name}`}
                          defaultValue={s.name}
                          required
                          maxLength={40}
                          className={control}
                        />
                        <button type="submit" disabled={busy} className={primaryButton}>
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setRenaming(null)}
                          className={secondaryButton}
                        >
                          Cancel
                        </button>
                      </form>
                    ) : (
                      <span className="text-body">
                        {s.name}
                        {s.archived ? <span className="text-secondary"> (archived)</span> : null}
                        <span className="text-label text-secondary">
                          {' '}
                          · {s.jobCount === 1 ? '1 job' : `${s.jobCount} jobs`}
                        </span>
                      </span>
                    )}
                    {renaming === s.id ? null : (
                      <span className="flex gap-2">
                        {!s.archived ? (
                          <button
                            type="button"
                            onClick={() => setRenaming(s.id)}
                            className={secondaryButton}
                          >
                            Rename
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void change(s, { archived: !s.archived })}
                          className={secondaryButton}
                        >
                          {s.archived ? 'Restore' : 'Archive'}
                        </button>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-label text-secondary">No custom statuses.</p>
            )}
            <form onSubmit={(e) => void add(base, e)} className="flex flex-wrap items-end gap-2">
              <label className="grid gap-1 text-label font-medium">
                New custom status
                <input
                  name="name"
                  required
                  maxLength={40}
                  placeholder={base === 'on_hold' ? 'e.g. Waiting for parts' : undefined}
                  className={control}
                />
              </label>
              <button type="submit" disabled={busy} className={secondaryButton}>
                Add to {JOB_STATUS_LABELS[base]}
              </button>
            </form>
          </section>
        );
      })}
    </div>
  );
}
