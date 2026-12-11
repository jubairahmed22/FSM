'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Briefcase } from 'lucide-react';
import type { Job, Quote } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { ReasonDialog } from '@/components/reason-dialog';
import { primaryButton } from '@/components/ui';
import { sendJson } from '@/lib/client-api';

/** QUO-005: an approved quote becomes one job with the approved lines and terms. */
export function ConvertToJobAction({
  organizationId,
  quote,
}: {
  organizationId: string;
  quote: Quote;
}) {
  const router = useRouter();
  const { toast, confirm } = useFeedback();
  const [busy, setBusy] = useState(false);
  const [depositBlock, setDepositBlock] = useState<string | null>(null);

  async function convert() {
    const ok = await confirm({
      title: `Create a job from ${quote.number}?`,
      body: 'The job copies the approved lines and terms. A quote can become only one job.',
      confirmLabel: 'Create job',
    });
    if (!ok) return;
    await send();
  }

  async function send(depositOverrideReason?: string) {
    setBusy(true);
    const result = await sendJson<Job>(
      `/api/v1/quotes/${quote.id}/convert-to-job`,
      { version: quote.version, ...(depositOverrideReason ? { depositOverrideReason } : {}) },
      { organizationId },
    );
    setBusy(false);
    setDepositBlock(null);
    if (!result.ok && result.problem.code === 'deposit_unpaid') {
      // QUO-007: the organization asks for the deposit before work starts.
      setDepositBlock(result.problem.detail ?? 'The deposit is not recorded yet.');
      return;
    }
    if (result.ok) {
      toast(`Created ${result.data.number}.`);
      router.push(`/app/jobs/${result.data.id}`);
      router.refresh();
    } else {
      toast(result.problem.detail ?? 'The job was not created.', 'error');
      router.refresh();
    }
  }

  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={() => void convert()}
        className={primaryButton}
      >
        <Briefcase aria-hidden="true" className="size-4" />
        Convert to job
      </button>
      {depositBlock ? (
        <ReasonDialog
          title="Deposit not recorded"
          hint={depositBlock}
          label="Reason to start without the deposit"
          confirmLabel="Create job anyway"
          onCancel={() => setDepositBlock(null)}
          onSubmit={(reason) => void send(reason)}
        />
      ) : null}
    </>
  );
}
