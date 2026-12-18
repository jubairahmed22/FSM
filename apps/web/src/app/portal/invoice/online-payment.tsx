'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, CreditCard, Loader2 } from 'lucide-react';
import type { InvoicePaymentStatus, StartedInvoicePayment } from '@fsm/contracts';
import { primaryButton } from '@/components/ui';
import { sendJson } from '@/lib/client-api';

/** The invoice link token, kept for the return from the provider (its URL has no fragment). */
const storageKey = (paymentId: string) => `fsm.invoice-payment.${paymentId}`;

/** The payment the customer is returning from, if any (`?payment=` on the return URL). */
export function returningPaymentId(): string | null {
  const id = new URLSearchParams(window.location.search).get('payment');
  return id && /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}

/** The token saved before leaving for the provider, when the return URL carries none. */
export function storedToken(paymentId: string | null): string {
  if (!paymentId) return '';
  try {
    return window.sessionStorage.getItem(storageKey(paymentId)) ?? '';
  } catch {
    return '';
  }
}

/** CUS-003: sends the customer to the business's payment provider for the balance. */
export function PayOnlineButton({ token, label }: { token: string; label: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function pay() {
    setBusy(true);
    setError(null);
    const r = await sendJson<StartedInvoicePayment>('/api/v1/public/invoices/pay', { token });
    if (!r.ok) {
      setBusy(false);
      setError(r.problem.detail ?? 'The payment could not be started. Try again.');
      return;
    }
    try {
      window.sessionStorage.setItem(storageKey(r.data.paymentId), token);
    } catch {
      // Without storage the return page asks the customer to reopen their link.
    }
    window.location.assign(r.data.checkoutUrl);
  }
  return (
    <div className="grid justify-items-end gap-1">
      <button type="button" className={primaryButton} onClick={pay} disabled={busy}>
        {busy ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : null}
        <CreditCard aria-hidden="true" className="size-4" />
        {label}
      </button>
      {error ? (
        <p role="alert" className="text-label text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

type Check =
  | { kind: 'checking' }
  | { kind: 'done'; status: InvoicePaymentStatus }
  | { kind: 'waiting'; status: InvoicePaymentStatus | null }
  | { kind: 'error' };

const ATTEMPTS = 10;
const INTERVAL_MS = 2000;

/**
 * Shown when the customer comes back from the provider. Coming back says nothing about the
 * payment: the page asks the app, which only reports what the provider confirmed.
 */
export function PaymentReturn({
  token,
  paymentId,
  onSettled,
}: {
  token: string;
  paymentId: string;
  onSettled: () => void;
}) {
  const [check, setCheck] = useState<Check>({ kind: 'checking' });
  const settled = useRef(onSettled);
  useEffect(() => {
    settled.current = onSettled;
  });

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async (attempt: number) => {
      const r = await sendJson<InvoicePaymentStatus>('/api/v1/public/invoices/payment-status', {
        token,
        paymentId,
      });
      if (cancelled) return;
      if (!r.ok) {
        setCheck({ kind: 'error' });
        return;
      }
      if (r.data.status !== 'pending') {
        setCheck({ kind: 'done', status: r.data });
        settled.current();
        return;
      }
      if (attempt + 1 >= ATTEMPTS) {
        setCheck({ kind: 'waiting', status: r.data });
        return;
      }
      timer = setTimeout(() => void poll(attempt + 1), INTERVAL_MS);
    };
    void poll(0);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [token, paymentId]);

  if (check.kind === 'checking') {
    return (
      <Banner tone="border-border bg-surface" icon={<Loader2 className="animate-spin" />}>
        <strong>Confirming your payment…</strong> We are checking with the payment provider. This
        usually takes a few seconds.
      </Banner>
    );
  }
  if (check.kind === 'error') {
    return (
      <Banner tone="border-border bg-surface" icon={<AlertTriangle />}>
        <strong>We could not check your payment.</strong> If you paid, it will show on this invoice
        once the payment provider confirms it. You do not need to pay again.
      </Banner>
    );
  }
  if (check.kind === 'waiting') {
    return (
      <Banner tone="border-border bg-surface" icon={<Loader2 />}>
        <strong>Waiting for the payment provider.</strong> If you completed the payment, it will
        show on this invoice once they confirm it. You do not need to pay again.
      </Banner>
    );
  }
  if (check.status.status === 'succeeded') {
    return (
      <Banner
        tone="border-success bg-success-subtle"
        icon={<CheckCircle2 className="text-success" />}
      >
        <strong>Payment received.</strong> Thank you — the payment provider confirmed your payment.
      </Banner>
    );
  }
  return (
    <Banner tone="border-danger bg-surface" icon={<AlertTriangle className="text-danger" />}>
      <strong>Your payment did not go through.</strong>{' '}
      {check.status.status === 'cancelled'
        ? 'The payment was cancelled.'
        : 'The payment provider did not take the payment.'}{' '}
      Nothing has been paid on this invoice.
    </Banner>
  );
}

function Banner({
  tone,
  icon,
  children,
}: {
  tone: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div
      role="status"
      data-testid="payment-return-status"
      className={`flex gap-3 rounded-lg border p-4 text-body ${tone}`}
    >
      <span aria-hidden="true" className="mt-0.5 [&>svg]:size-5">
        {icon}
      </span>
      <p>{children}</p>
    </div>
  );
}
