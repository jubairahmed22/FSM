import type { Metadata } from 'next';
import { ShieldAlert } from 'lucide-react';
import type { WebhookEndpoint } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { WebhookManager } from './webhook-manager';

export const metadata: Metadata = { title: 'Webhooks' };

export default async function WebhooksPage() {
  const me = await requireMe('/app/settings/webhooks');
  const organization = await requireActiveOrganization(me);
  if (!organization.membership.permissions.includes('integrations.manage')) {
    return (
      <EmptyState
        icon={<ShieldAlert className="size-8" />}
        title="Only owners and admins can manage webhooks"
      >
        Ask an owner or admin to connect another system.
      </EmptyState>
    );
  }
  const endpoints = await apiGet<{ data: WebhookEndpoint[] }>('/webhooks', organization.id);
  return (
    <>
      <PageHeader
        title="Webhooks"
        description="Send business events to another system as they happen. Each request is signed, retried if your endpoint is down, and logged."
      />
      <WebhookManager organizationId={organization.id} endpoints={endpoints.body?.data ?? []} />
    </>
  );
}
