import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { ShieldAlert } from 'lucide-react';
import type { RequestForm, ServiceCategory } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { RequestFormsManager } from './manager';

export const metadata: Metadata = { title: 'Online request form' };

export default async function RequestFormsPage() {
  const me = await requireMe('/app/settings/request-forms');
  const organization = await requireActiveOrganization(me);
  if (!organization.membership.permissions.includes('organization.settings.manage')) {
    return (
      <EmptyState
        icon={<ShieldAlert className="size-8" />}
        title="Only owners and admins can manage the online form"
      >
        Ask an owner or admin for the link to share with customers.
      </EmptyState>
    );
  }
  const [forms, categories] = await Promise.all([
    apiGet<{ data: RequestForm[] }>('/request-forms', organization.id),
    apiGet<{ data: ServiceCategory[] }>('/catalog/categories?status=active', organization.id),
  ]);
  const h = await headers();
  const origin = `${h.get('x-forwarded-proto') ?? 'http'}://${h.get('host')}`;
  return (
    <>
      <PageHeader
        title="Online request form"
        description="A hosted form customers can use to send you requests. Link to it from your website."
      />
      <RequestFormsManager
        organizationId={organization.id}
        forms={forms.body?.data ?? []}
        categories={categories.body?.data ?? []}
        origin={process.env.PUBLIC_URL ?? origin}
      />
    </>
  );
}
