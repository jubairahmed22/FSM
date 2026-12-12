import type { Metadata } from 'next';
import Link from 'next/link';
import { ScrollText, ShieldAlert } from 'lucide-react';
import type { WebhookDelivery, WebhookEndpoint } from '@fsm/contracts';
import {
  WEBHOOK_DELIVERY_STATUSES,
  WEBHOOK_EVENT_LABELS,
  WEBHOOK_EVENT_TYPES,
  WEBHOOK_TEST_EVENT,
} from '@fsm/domain';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { filterControl, secondaryButton, textLink } from '@/components/ui';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { DELIVERY_STATUS_LABELS } from '../delivery-status';
import { DeliveryRow } from './delivery-row';

export const metadata: Metadata = { title: 'Webhook delivery log' };

const KEYS = ['endpointId', 'status', 'eventType', 'cursor'] as const;
type Search = Partial<Record<(typeof KEYS)[number], string>>;

export default async function WebhookDeliveriesPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const me = await requireMe('/app/settings/webhooks/deliveries');
  const organization = await requireActiveOrganization(me);
  if (!organization.membership.permissions.includes('integrations.manage')) {
    return (
      <EmptyState
        icon={<ShieldAlert className="size-8" />}
        title="Only owners and admins can see webhook deliveries"
      >
        Ask an owner or admin for access.
      </EmptyState>
    );
  }
  const search = await searchParams;
  const query = new URLSearchParams({ limit: '50' });
  for (const key of KEYS) if (search[key]) query.set(key, search[key]!);
  const [deliveries, endpoints] = await Promise.all([
    apiGet<{ data: WebhookDelivery[]; nextCursor: string | null }>(
      `/webhook-deliveries?${query}`,
      organization.id,
    ),
    apiGet<{ data: WebhookEndpoint[] }>('/webhooks', organization.id),
  ]);
  const body = deliveries.body;
  const filters = new URLSearchParams();
  for (const key of ['endpointId', 'status', 'eventType'] as const) {
    if (search[key]) filters.set(key, search[key]!);
  }

  return (
    <>
      <PageHeader
        title="Webhook delivery log"
        description="Every event sent to your endpoints, with each attempt and the answer it got. Failed deliveries can be sent again with the same event id."
      />
      <p>
        <Link href="/app/settings/webhooks" className={textLink}>
          Back to webhooks
        </Link>
      </p>
      <form className="flex flex-wrap items-end gap-3" action="/app/settings/webhooks/deliveries">
        <label className="flex flex-col gap-1 text-label font-medium">
          Endpoint
          <select
            name="endpointId"
            defaultValue={search.endpointId ?? ''}
            className={filterControl}
          >
            <option value="">All endpoints</option>
            {(endpoints.body?.data ?? []).map((e) => (
              <option key={e.id} value={e.id}>
                {e.url}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-label font-medium">
          Status
          <select name="status" defaultValue={search.status ?? ''} className={filterControl}>
            <option value="">Any status</option>
            {WEBHOOK_DELIVERY_STATUSES.map((s) => (
              <option key={s} value={s}>
                {DELIVERY_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-label font-medium">
          Event
          <select name="eventType" defaultValue={search.eventType ?? ''} className={filterControl}>
            <option value="">Any event</option>
            {WEBHOOK_EVENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {WEBHOOK_EVENT_LABELS[t]}
              </option>
            ))}
            <option value={WEBHOOK_TEST_EVENT}>Test event</option>
          </select>
        </label>
        <button type="submit" className={secondaryButton}>
          Apply
        </button>
      </form>

      {!body ? (
        <p role="alert" className="text-danger">
          The delivery log could not be loaded. Reload to try again.
        </p>
      ) : body.data.length === 0 ? (
        <EmptyState icon={<ScrollText className="size-8" />} title="No deliveries match">
          Events appear here as soon as they are queued for an endpoint.
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full text-left text-body">
            <caption className="sr-only">Webhook deliveries, newest first</caption>
            <thead className="text-label text-secondary">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Queued
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Event
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Endpoint
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Status
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Last answer
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            {body.data.map((d) => (
              <DeliveryRow key={d.id} organizationId={organization.id} delivery={d} />
            ))}
          </table>
        </div>
      )}
      <div className="flex gap-3">
        {search.cursor ? (
          <Link href={`/app/settings/webhooks/deliveries?${filters}`} className={textLink}>
            Newest deliveries
          </Link>
        ) : null}
        {body?.nextCursor ? (
          <Link
            href={`/app/settings/webhooks/deliveries?${new URLSearchParams([...filters, ['cursor', body.nextCursor]])}`}
            className={textLink}
          >
            Older deliveries
          </Link>
        ) : null}
      </div>
    </>
  );
}
