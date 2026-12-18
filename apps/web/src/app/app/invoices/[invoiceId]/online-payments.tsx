'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { OnlinePayment } from '@fsm/contracts';
import { ONLINE_PAYMENT_STATUS_LABELS, PAYMENT_PROVIDER_LABELS } from '@fsm/domain';
import { useFeedback } from '@/components/feedback';
import { formatMoney, secondaryButton } from '@/components/ui';
import { sendJson } from '@/lib/client-api';

/**
 * FIN-006: the customer's online payment attempts on this invoice. Only the provider's verified
 * events or its answer to "Check with provider" change them; money the invoice no longer owed is
 * shown as unallocated so the office can refund it in the provider.
 */
export function OnlinePayments({
  organizationId,
  invoiceId,
  locale,
  items,
  canCheck,
  when,
}: {
  organizationId: string;
  invoiceId: string;
  locale: string;
  items: OnlinePayment[];
  canCheck: boolean;
  /** Pre-formatted creation times, by attempt id. */
  when: Record<string, string>;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [busy, setBusy] = useState<string | null>(null);

  async function check(id: string) {
    setBusy(id);
    const r = await sendJson<OnlinePayment>(
      `/api/v1/invoices/${invoiceId}/online-payments/${id}/check`,
      undefined,
      { organizationId },
    );
    setBusy(null);
    if (!r.ok) {
      toast(r.problem.detail ?? 'The provider could not be reached.', 'error');
      return;
    }
    toast(
      r.data.status === 'pending'
        ? 'The provider is still waiting for the customer.'
        : `The provider reports: ${ONLINE_PAYMENT_STATUS_LABELS[r.data.status].toLowerCase()}.`,
    );
    router.refresh();
  }

  return (
    <section
      aria-labelledby="online-payments-heading"
      className="overflow-x-auto rounded-lg border border-border bg-surface"
    >
      <h2 id="online-payments-heading" className="px-4 pt-3 text-title-sm font-semibold">
        Online payments
      </h2>
      <table className="w-full text-left text-body">
        <caption className="sr-only">Online payment attempts</caption>
        <thead className="text-label text-secondary">
          <tr>
            <th scope="col" className="px-4 py-2 font-medium">
              Started
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Status
            </th>
            <th scope="col" className="px-4 py-2 text-right font-medium">
              Amount
            </th>
            {canCheck ? (
              <th scope="col" className="px-4 py-2">
                <span className="sr-only">Actions</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {items.map((p) => {
            const money = (v: string) => formatMoney(v, p.currency, locale);
            return (
              <tr
                key={p.id}
                data-testid="online-payment-row"
                className="border-t border-border align-top"
              >
                <td className="px-4 py-2">
                  {when[p.id]}
                  <span className="block text-label text-secondary">
                    {PAYMENT_PROVIDER_LABELS[p.provider]} · {p.providerReference}
                  </span>
                </td>
                <td className="px-4 py-2">
                  {ONLINE_PAYMENT_STATUS_LABELS[p.status]}
                  {p.failureReason ? (
                    <span className="block text-label text-secondary">{p.failureReason}</span>
                  ) : null}
                  {p.allocation === 'partially_allocated' || p.allocation === 'unallocated' ? (
                    <span className="block text-label text-danger">
                      {money(p.unallocated)} was more than the invoice still owed. Refund it in the
                      payment provider.
                    </span>
                  ) : null}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">{money(p.amount)}</td>
                {canCheck ? (
                  <td className="px-4 py-2 text-right">
                    {p.status === 'pending' ? (
                      <button
                        type="button"
                        className={secondaryButton}
                        disabled={busy !== null}
                        onClick={() => void check(p.id)}
                      >
                        <RefreshCw aria-hidden="true" className="size-4" />
                        Check with provider
                      </button>
                    ) : null}
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
