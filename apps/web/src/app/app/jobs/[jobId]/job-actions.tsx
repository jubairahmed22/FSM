'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { Job } from '@fsm/contracts';
import { jobActions, type JobAction } from '@fsm/domain';
import { useFeedback } from '@/components/feedback';
import { ReasonDialog } from '@/components/reason-dialog';
import { secondaryButton } from '@/components/ui';
import { sendJson } from '@/lib/client-api';

const LABELS: Record<JobAction, string> = {
  mark_ready: 'Mark ready',
  hold: 'Put on hold',
  resume: 'Resume',
  cancel: 'Cancel job',
};

/** PRD 7.3: explicit status actions; hold and cancel ask for a reason. */
export function JobActions({ organizationId, job }: { organizationId: string; job: Job }) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [asking, setAsking] = useState<JobAction | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: JobAction, reason?: string) {
    setBusy(true);
    const result = await sendJson<Job>(
      `/api/v1/jobs/${job.id}/status`,
      { action, version: job.version, ...(reason ? { reason } : {}) },
      { organizationId },
    );
    setBusy(false);
    setAsking(null);
    if (result.ok) {
      toast(`${job.number}: ${LABELS[action].toLowerCase()} done.`);
      router.refresh();
    } else {
      toast(result.problem.detail ?? 'The job was not changed.', 'error');
      if (result.status === 409) router.refresh();
    }
  }

  return (
    <>
      {jobActions(job.status).map((action) => (
        <button
          key={action}
          type="button"
          disabled={busy}
          onClick={() =>
            action === 'hold' || action === 'cancel' ? setAsking(action) : void run(action)
          }
          className={`${secondaryButton} ${action === 'cancel' ? 'text-danger' : ''}`}
        >
          {LABELS[action]}
        </button>
      ))}
      {asking ? (
        <ReasonDialog
          title={asking === 'hold' ? `Put ${job.number} on hold` : `Cancel ${job.number}`}
          hint={
            asking === 'cancel'
              ? 'Open visits are cancelled too. The job stays in history.'
              : 'The reason is shown on the job until it resumes.'
          }
          confirmLabel={LABELS[asking]}
          onCancel={() => setAsking(null)}
          onSubmit={(reason) => void run(asking, reason)}
        />
      ) : null}
    </>
  );
}
