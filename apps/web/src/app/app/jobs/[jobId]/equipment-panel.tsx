'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { Asset } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { secondaryButton } from '@/components/ui';
import { sendJson } from '@/lib/client-api';

/** JOB-008: the equipment a job works on, picked from what is at the job location. */
export function EquipmentPanel({
  organizationId,
  jobId,
  customerId,
  linked,
  available,
  canEdit,
}: {
  organizationId: string;
  jobId: string;
  customerId: string;
  linked: Asset[];
  /** Active equipment at the job location; given when the job can be edited. */
  available: Asset[] | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [editing, setEditing] = useState(false);
  const [chosen, setChosen] = useState(() => new Set(linked.map((a) => a.id)));
  const [busy, setBusy] = useState(false);
  // Linked items stay listed even if archived since.
  const options = [
    ...linked,
    ...(available ?? []).filter((a) => !linked.some((l) => l.id === a.id)),
  ];

  async function save() {
    setBusy(true);
    const result = await sendJson<{ data: Asset[] }>(
      `/api/v1/jobs/${jobId}/assets`,
      { assetIds: [...chosen] },
      { method: 'PUT', organizationId },
    );
    setBusy(false);
    if (result.ok) {
      toast('Equipment updated.');
      setEditing(false);
      router.refresh();
    } else {
      toast(result.problem.detail ?? 'The equipment was not changed.', 'error');
    }
  }

  return (
    <section
      aria-labelledby="equipment-heading"
      className="grid gap-2 rounded-lg border border-border bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="equipment-heading" className="text-title-sm font-semibold">
          Equipment
        </h2>
        {canEdit && available && !editing ? (
          <button type="button" onClick={() => setEditing(true)} className={secondaryButton}>
            Choose equipment
          </button>
        ) : null}
      </div>
      {editing ? (
        options.length === 0 ? (
          <p className="text-body text-secondary">
            No equipment is recorded at this location.{' '}
            <Link
              href={`/app/assets/new?customerId=${customerId}`}
              className="text-brand underline"
            >
              Add equipment
            </Link>
          </p>
        ) : (
          <fieldset className="grid gap-2">
            <legend className="sr-only">Equipment at the job location</legend>
            {options.map((a) => (
              <label key={a.id} className="flex items-center gap-2 text-body">
                <input
                  type="checkbox"
                  checked={chosen.has(a.id)}
                  onChange={(ev) => {
                    const next = new Set(chosen);
                    if (ev.target.checked) next.add(a.id);
                    else next.delete(a.id);
                    setChosen(next);
                  }}
                  className="size-4"
                />
                {a.name}
                {a.serialNumber ? (
                  <span className="text-label text-secondary">· {a.serialNumber}</span>
                ) : null}
              </label>
            ))}
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void save()}
                className="inline-flex h-10 items-center rounded-md bg-brand px-4 font-medium text-brand-contrast hover:bg-brand-hover"
              >
                Save equipment
              </button>
              <button
                type="button"
                onClick={() => {
                  setChosen(new Set(linked.map((a) => a.id)));
                  setEditing(false);
                }}
                className={secondaryButton}
              >
                Cancel
              </button>
            </div>
          </fieldset>
        )
      ) : linked.length === 0 ? (
        <p className="text-body text-secondary">No equipment linked to this job.</p>
      ) : (
        <ul className="grid gap-1" data-testid="job-equipment">
          {linked.map((a) => (
            <li key={a.id}>
              <Link href={`/app/assets/${a.id}`} className="text-brand underline">
                {a.name}
              </Link>
              {a.model ? <span className="text-label text-secondary"> · {a.model}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
