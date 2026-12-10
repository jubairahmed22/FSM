'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { Quote } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { ReasonDialog } from '@/components/reason-dialog';
import { secondaryButton } from '@/components/ui';
import { sendJson } from '@/lib/client-api';

/** PRD 7.2: voiding needs a reason and keeps the quote in history. */
export function VoidQuoteAction({
  organizationId,
  quote,
}: {
  organizationId: string;
  quote: Quote;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);

  async function voidQuote(reason: string) {
    setBusy(true);
    const result = await sendJson(
      `/api/v1/quotes/${quote.id}/void`,
      { version: quote.version, reason },
      { organizationId },
    );
    setBusy(false);
    setAsking(false);
    if (result.ok) {
      toast(`${quote.number} was voided.`);
      router.refresh();
    } else {
      toast(result.problem.detail ?? 'The quote was not voided.', 'error');
      if (result.status === 409) router.refresh();
    }
  }

  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={() => setAsking(true)}
        className={`${secondaryButton} text-danger`}
      >
        Void quote
      </button>
      {asking ? (
        <ReasonDialog
          title={`Void ${quote.number}`}
          hint="The quote stays in history and can no longer be sent or approved."
          confirmLabel="Void quote"
          onCancel={() => setAsking(false)}
          onSubmit={(reason) => void voidQuote(reason)}
        />
      ) : null}
    </>
  );
}
