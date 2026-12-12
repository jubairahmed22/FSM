'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw } from 'lucide-react';
import type { WebhookDelivery, WebhookDeliveryDetail } from '@fsm/contracts';
import { WEBHOOK_EVENT_LABELS, type WebhookEventType } from '@fsm/domain';
import { useDisplayFormat } from '@/components/display-format';
import { useFeedback } from '@/components/feedback';
import { secondaryButton } from '@/components/ui';
import { getJson, sendJson } from '@/lib/client-api';
import { DeliveryStatusBadge } from '../delivery-status';

const eventLabel = (type: string) =>
  type === 'webhook.test' ? 'Test event' : (WEBHOOK_EVENT_LABELS[type as WebhookEventType] ?? type);

/** One delivery: summary row, with the signed body and attempt history on demand. */
export function DeliveryRow({
  organizationId,
  delivery,
}: {
  organizationId: string;
  delivery: WebhookDelivery;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const format = useDisplayFormat();
  const [detail, setDetail] = useState<WebhookDeliveryDetail | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const panelId = `delivery-${delivery.id}`;

  async function toggle() {
    if (open) return setOpen(false);
    setOpen(true);
    const r = await getJson<WebhookDeliveryDetail>(
      `/api/v1/webhook-deliveries/${delivery.id}`,
      organizationId,
    );
    if (r.ok) setDetail(r.data);
    else toast(r.problem.detail ?? 'Could not load the delivery.', 'error');
  }

  async function replay() {
    setBusy(true);
    const r = await sendJson<WebhookDelivery>(
      `/api/v1/webhook-deliveries/${delivery.id}/replay`,
      undefined,
      { method: 'POST', organizationId },
    );
    setBusy(false);
    if (r.ok) {
      toast('Delivery queued again with the same event id.');
      setDetail(null);
      setOpen(false);
      router.refresh();
    } else toast(r.problem.detail ?? 'Not replayed.', 'error');
  }

  return (
    <tbody data-testid="webhook-delivery">
      <tr className="border-t border-border align-top">
        <td className="whitespace-nowrap px-4 py-2">
          <time dateTime={delivery.createdAt}>{format.dateTime(delivery.createdAt)}</time>
        </td>
        <td className="px-4 py-2">
          {eventLabel(delivery.eventType)}
          <span className="block font-mono text-caption text-secondary">{delivery.eventId}</span>
        </td>
        <td className="max-w-64 break-all px-4 py-2 text-label">{delivery.endpointUrl}</td>
        <td className="px-4 py-2">
          <DeliveryStatusBadge status={delivery.status} />
          <span className="mt-1 block text-caption text-secondary">
            {delivery.attempts} of {delivery.maxAttempts} attempts
            {delivery.replayCount > 0 ? ` · replayed ${delivery.replayCount}×` : ''}
            {delivery.nextAttemptAt ? ` · next ${format.dateTime(delivery.nextAttemptAt)}` : ''}
          </span>
        </td>
        <td className="px-4 py-2 text-label">
          {delivery.lastStatusCode !== null
            ? `HTTP ${delivery.lastStatusCode}`
            : (delivery.lastError ?? '—')}
        </td>
        <td className="whitespace-nowrap px-4 py-2">
          <div className="flex gap-2">
            <button
              type="button"
              className={secondaryButton}
              aria-expanded={open}
              aria-controls={panelId}
              onClick={() => void toggle()}
            >
              {open ? (
                <ChevronDown aria-hidden="true" className="size-4" />
              ) : (
                <ChevronRight aria-hidden="true" className="size-4" />
              )}
              Details
            </button>
            {delivery.status !== 'pending' ? (
              <button
                type="button"
                className={secondaryButton}
                disabled={busy}
                onClick={() => void replay()}
              >
                <RotateCcw aria-hidden="true" className="size-4" />
                Send again
              </button>
            ) : null}
          </div>
        </td>
      </tr>
      {open ? (
        <tr id={panelId} className="bg-surface-muted">
          <td colSpan={6} className="px-4 py-3">
            {!detail ? (
              <p className="text-label text-secondary">Loading…</p>
            ) : (
              <div className="grid gap-3">
                <div>
                  <h3 className="text-label font-semibold">Attempts</h3>
                  {detail.attemptLog.length === 0 ? (
                    <p className="text-label text-secondary">Not attempted yet.</p>
                  ) : (
                    <ol className="grid gap-1 text-label">
                      {detail.attemptLog.map((a) => (
                        <li key={a.attempt}>
                          #{a.attempt} · {format.dateTime(a.attemptedAt)} ·{' '}
                          {a.statusCode !== null ? `HTTP ${a.statusCode}` : 'No answer'}
                          {a.error && a.statusCode === null ? ` · ${a.error}` : ''} · {a.durationMs}{' '}
                          ms
                          {a.responseExcerpt ? (
                            <code className="mt-0.5 block break-all text-caption text-secondary">
                              {a.responseExcerpt}
                            </code>
                          ) : null}
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
                <div>
                  <h3 className="text-label font-semibold">Body</h3>
                  <pre className="overflow-x-auto rounded-sm bg-surface p-2 text-caption">
                    {JSON.stringify(detail.body, null, 2)}
                  </pre>
                </div>
              </div>
            )}
          </td>
        </tr>
      ) : null}
    </tbody>
  );
}
