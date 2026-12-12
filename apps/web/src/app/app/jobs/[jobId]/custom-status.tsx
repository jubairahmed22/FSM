'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { Job, JobCustomStatus } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { sendJson } from '@/lib/client-api';

/**
 * CFG-002: the job's custom status within its fixed status. Only custom statuses of the current
 * fixed status are offered; an archived one stays shown until it is changed.
 */
export function CustomStatusPicker({
  organizationId,
  job,
  statuses,
  canUpdate,
}: {
  organizationId: string;
  job: Job;
  statuses: JobCustomStatus[];
  canUpdate: boolean;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [busy, setBusy] = useState(false);
  const options = statuses.filter((s) => s.baseStatus === job.status && !s.archived);
  const current = job.customStatus;

  if (!canUpdate || (options.length === 0 && !current)) {
    return current ? (
      <span data-testid="job-custom-status" className="text-label text-secondary">
        {current.name}
        {current.archived ? ' (archived)' : ''}
      </span>
    ) : null;
  }

  async function change(customStatusId: string | null) {
    setBusy(true);
    const r = await sendJson<Job>(
      `/api/v1/jobs/${job.id}/custom-status`,
      { customStatusId, version: job.version },
      { method: 'PUT', organizationId },
    );
    setBusy(false);
    if (r.ok) {
      toast(r.data.customStatus ? `Now “${r.data.customStatus.name}”.` : 'Custom status cleared.');
    } else toast(r.problem.detail ?? 'Not changed.', 'error');
    router.refresh();
  }

  return (
    <label className="inline-flex items-center gap-2 text-label text-secondary">
      Stage
      <select
        value={current?.id ?? ''}
        disabled={busy}
        onChange={(e) => void change(e.target.value || null)}
        className="h-9 rounded-md border border-border-strong bg-surface px-2 text-label text-primary"
      >
        <option value="">None</option>
        {current?.archived ? <option value={current.id}>{current.name} (archived)</option> : null}
        {options.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    </label>
  );
}
