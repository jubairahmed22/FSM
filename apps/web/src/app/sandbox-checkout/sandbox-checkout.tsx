'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { FlaskConical } from 'lucide-react';
import type { SandboxCheckout } from '@fsm/contracts';
import { formatMoney, primaryButton, secondaryButton } from '@/components/ui';
import { sendJson } from '@/lib/client-api';

const subscribe = (onChange: () => void) => {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
};
const readReference = () => decodeURIComponent(window.location.hash.slice(1));
const serverReference = () => null;

type Outcome = 'succeeded' | 'failed' | 'cancelled';

export function SandboxCheckoutView() {
  const reference = useSyncExternalStore(subscribe, readReference, serverReference);
  const [checkout, setCheckout] = useState<SandboxCheckout | 'missing' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!reference) return;
    void sendJson<SandboxCheckout>('/api/v1/sandbox-payments/view', { reference }).then((r) =>
      setCheckout(r.ok ? r.data : 'missing'),
    );
  }, [reference]);

  async function finish(outcome: Outcome, notify = true) {
    setBusy(true);
    setError(null);
    const r = await sendJson<{ returnUrl: string }>('/api/v1/sandbox-payments/complete', {
      reference,
      outcome,
      notify,
    });
    if (!r.ok) {
      setBusy(false);
      setError(r.problem.detail ?? 'Something went wrong.');
      return;
    }
    window.location.assign(r.data.returnUrl);
  }

  if (reference === '' || checkout === 'missing') {
    return (
      <section className="rounded-lg border border-border bg-surface p-6">
        <h1 className="text-title-sm font-semibold">This checkout is not available</h1>
        <p className="mt-2 text-body text-secondary">
          The sandbox payment provider is turned off, or this checkout does not exist.
        </p>
      </section>
    );
  }
  if (!checkout) {
    return (
      <p role="status" className="text-body text-secondary">
        Loading…
      </p>
    );
  }
  return (
    <section
      aria-labelledby="sandbox-heading"
      className="grid gap-4 rounded-lg border border-border bg-surface p-6"
    >
      <div className="flex items-center gap-2 rounded-md bg-surface-muted p-3 text-label">
        <FlaskConical aria-hidden="true" className="size-4" />
        Sandbox — a simulated payment provider. No real money moves.
      </div>
      <div>
        <h1 id="sandbox-heading" className="text-title-sm font-semibold">
          {checkout.description}
        </h1>
        <p className="mt-1 text-title-lg font-semibold tabular-nums" data-testid="sandbox-amount">
          {formatMoney(checkout.amount, checkout.currency, 'en')}
        </p>
      </div>
      {checkout.status === 'succeeded' ? (
        <p className="text-body">This checkout has already been paid.</p>
      ) : (
        <div className="grid gap-2">
          <button
            type="button"
            className={primaryButton}
            disabled={busy}
            onClick={() => void finish('succeeded')}
          >
            Pay
          </button>
          <button
            type="button"
            className={secondaryButton}
            disabled={busy}
            onClick={() => void finish('failed')}
          >
            Decline the payment
          </button>
          <button
            type="button"
            className={secondaryButton}
            disabled={busy}
            onClick={() => void finish('cancelled')}
          >
            Cancel and go back
          </button>
          <button
            type="button"
            className={secondaryButton}
            disabled={busy}
            onClick={() => void finish('succeeded', false)}
          >
            Pay, but lose the webhook
          </button>
          <p className="text-label text-secondary">
            “Lose the webhook” takes the payment without notifying the app, to show that the app
            confirms with the provider instead of trusting the return.
          </p>
        </div>
      )}
      {error ? (
        <p role="alert" className="text-label text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}
