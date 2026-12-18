'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { CheckCircle2, CircleAlert, CircleDashed, ExternalLink } from 'lucide-react';
import type { PaymentAccount, PaymentAccountLink } from '@fsm/contracts';
import { PAYMENT_ACCOUNT_STATUS_LABELS } from '@fsm/domain';
import { StatusBadge } from '@fsm/design-system';
import { useFeedback } from '@/components/feedback';
import { secondaryButton } from '@/components/ui';
import { sendJson } from '@/lib/client-api';

/**
 * D-4: the business connects its own Stripe account (Stripe-hosted onboarding) so customers'
 * online payments go straight to it. Which payment methods customers see — cards, Apple Pay,
 * Google Pay, Link, bank debits and others — is chosen in the business's own Stripe Dashboard.
 */
export function PaymentAccountPanel({
  organizationId,
  initial,
  canManage,
}: {
  organizationId: string;
  initial: PaymentAccount;
  canManage: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const { toast } = useFeedback();
  const [account, setAccount] = useState(initial);
  const [busy, setBusy] = useState<'link' | 'refresh' | null>(null);

  async function openOnboarding() {
    setBusy('link');
    const r = await sendJson<PaymentAccountLink>('/api/v1/payment-account/onboarding', undefined, {
      organizationId,
    });
    if (!r.ok) {
      setBusy(null);
      toast(r.problem.detail ?? 'Stripe could not be reached. Try again.', 'error');
      return;
    }
    window.location.assign(r.data.url);
  }

  async function refresh(quiet = false) {
    setBusy('refresh');
    const r = await sendJson<PaymentAccount>('/api/v1/payment-account/refresh', undefined, {
      organizationId,
    });
    setBusy(null);
    if (!r.ok) {
      toast(r.problem.detail ?? 'Stripe could not be reached. Try again.', 'error');
      return;
    }
    setAccount(r.data);
    if (!quiet || r.data.status === 'ready') {
      toast(
        r.data.status === 'ready'
          ? 'Stripe is ready. Customers can pay online.'
          : r.data.detail || PAYMENT_ACCOUNT_STATUS_LABELS[r.data.status!],
      );
    }
    router.refresh();
  }

  // Back from Stripe: ask for the new status; an expired link asks Stripe for a fresh one.
  const back = params.get('payments');
  useEffect(() => {
    if (!canManage || !account.connected || (back !== 'return' && back !== 'refresh')) return;
    const timer = setTimeout(() => {
      router.replace('/app/settings/business');
      void (back === 'return' ? refresh(true) : openOnboarding());
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [back]);

  if (!account.required) return null;
  const status = account.status;
  return (
    <section
      aria-labelledby="payment-account-heading"
      className="grid gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="payment-account-heading" className="text-title-sm font-semibold">
          Online payments with Stripe
        </h2>
        {status ? (
          <span data-testid="payment-account-status">
            <StatusBadge
              tone={status === 'ready' ? 'success' : status === 'restricted' ? 'danger' : 'warning'}
              icon={
                status === 'ready' ? (
                  <CheckCircle2 />
                ) : status === 'restricted' ? (
                  <CircleAlert />
                ) : (
                  <CircleDashed />
                )
              }
            >
              {PAYMENT_ACCOUNT_STATUS_LABELS[status]}
            </StatusBadge>
          </span>
        ) : null}
      </div>
      <p className="text-body text-secondary">
        Customers pay on Stripe&apos;s secure page, straight into your own Stripe account. They can
        use cards, Apple Pay, Google Pay, Link, bank payments and the other methods you turn on in
        your Stripe Dashboard. Stripe&apos;s fees and payouts are between you and Stripe.
      </p>
      {account.detail ? <p className="text-label">{account.detail}</p> : null}
      {canManage ? (
        <div className="flex flex-wrap gap-2">
          {status !== 'ready' ? (
            <button
              type="button"
              className={secondaryButton}
              disabled={busy !== null}
              onClick={() => void openOnboarding()}
            >
              <ExternalLink className="size-4" aria-hidden />
              {busy === 'link'
                ? 'Opening Stripe…'
                : account.connected
                  ? 'Continue Stripe setup'
                  : 'Connect Stripe'}
            </button>
          ) : null}
          {account.connected ? (
            <button
              type="button"
              className={secondaryButton}
              disabled={busy !== null}
              onClick={() => void refresh()}
            >
              {busy === 'refresh' ? 'Checking…' : 'Check status with Stripe'}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
