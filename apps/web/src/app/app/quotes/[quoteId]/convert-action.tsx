'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Briefcase } from 'lucide-react';
import type { Job, Quote } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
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

  async function convert() {
    const ok = await confirm({
      title: `Create a job from ${quote.number}?`,
      body: 'The job copies the approved lines and terms. A quote can become only one job.',
      confirmLabel: 'Create job',
    });
    if (!ok) return;
    setBusy(true);
    const result = await sendJson<Job>(
      `/api/v1/quotes/${quote.id}/convert-to-job`,
      { version: quote.version },
      { organizationId },
    );
    setBusy(false);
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
    <button type="button" disabled={busy} onClick={() => void convert()} className={primaryButton}>
      <Briefcase aria-hidden="true" className="size-4" />
      Convert to job
    </button>
  );
}
