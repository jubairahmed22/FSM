'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, CircleAlert, UserPlus } from 'lucide-react';
import type { VisitSuggestions } from '@fsm/contracts';
import { secondaryButton } from '@/components/ui';
import { getJson } from '@/lib/client-api';

/**
 * SCH-007: advisory suggestions for one visit. The ranking rules and each person's reasons are
 * shown; nothing happens until the dispatcher picks someone.
 */
export function SuggestionsDialog({
  organizationId,
  visitId,
  label,
  onAssign,
  onClose,
}: {
  organizationId: string;
  visitId: string;
  label: string;
  onAssign: (userId: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<VisitSuggestions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    ref.current?.showModal();
    let live = true;
    void getJson<VisitSuggestions>(`/api/v1/visits/${visitId}/suggestions`, organizationId).then(
      (r) => {
        if (!live) return;
        if (r.ok) setData(r.data);
        else setError(r.problem.detail ?? 'Suggestions are not available right now.');
      },
    );
    return () => {
      live = false;
    };
  }, [organizationId, visitId]);

  return (
    <dialog
      ref={ref}
      aria-labelledby="suggestions-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="m-auto w-full max-w-2xl rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40"
    >
      <div className="grid gap-4">
        <h2 id="suggestions-title" className="text-title-sm font-semibold">
          Suggested technicians for {label.toLowerCase()}
        </h2>
        {error ? (
          <p role="alert" className="text-label font-medium text-danger">
            {error}
          </p>
        ) : !data ? (
          <p className="text-body text-secondary" aria-live="polite">
            Working out suggestions…
          </p>
        ) : (
          <>
            <details className="text-label text-secondary">
              <summary className="cursor-pointer">How people are ranked</summary>
              <ol className="mt-1 list-decimal pl-5">
                {data.rules.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ol>
              {data.requiredSkills.length > 0 ? (
                <p className="mt-1">Required skills: {data.requiredSkills.join(', ')}</p>
              ) : (
                <p className="mt-1">This job lists no required skills.</p>
              )}
            </details>
            {data.suggestions.length === 0 ? (
              <p className="text-body text-secondary">Everyone is already on this visit.</p>
            ) : (
              <ol className="grid max-h-[60vh] gap-2 overflow-y-auto">
                {data.suggestions.map((s) => (
                  <li
                    key={s.userId}
                    data-testid="technician-suggestion"
                    aria-label={s.name}
                    className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-border p-3"
                  >
                    <div className="grid gap-1">
                      <span className="inline-flex items-center gap-2 font-medium">
                        {s.available ? (
                          <CheckCircle2 aria-hidden="true" className="size-4 text-success" />
                        ) : (
                          <CircleAlert aria-hidden="true" className="size-4 text-warning" />
                        )}
                        {s.name}
                        {s.jobTitle ? (
                          <span className="font-normal text-secondary">· {s.jobTitle}</span>
                        ) : null}
                      </span>
                      <ul className="grid gap-0.5 text-label text-secondary">
                        {s.reasons.map((r) => (
                          <li key={r}>{r}</li>
                        ))}
                        {s.conflicts.map((c) => (
                          <li key={`${c.kind}-${c.startAt}`} className="text-warning">
                            {c.message}
                          </li>
                        ))}
                      </ul>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        const ok = await onAssign(s.userId);
                        setBusy(false);
                        if (ok) onClose();
                      }}
                      className={secondaryButton}
                    >
                      <UserPlus aria-hidden="true" className="size-4" />
                      Assign {s.name}
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </>
        )}
        <div className="flex justify-end">
          <button type="button" onClick={onClose} className={secondaryButton}>
            Close
          </button>
        </div>
      </div>
    </dialog>
  );
}
