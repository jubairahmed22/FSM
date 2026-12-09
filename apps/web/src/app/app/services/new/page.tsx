import type { Metadata } from 'next';
import { ShieldAlert } from 'lucide-react';
import type { ServiceCategory } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { ItemForm } from '../item-form';

export const metadata: Metadata = { title: 'New service item' };

export default async function NewItemPage() {
  const me = await requireMe('/app/services/new');
  const organization = await requireActiveOrganization(me);
  if (!organization.membership.permissions.includes('service.manage')) {
    return (
      <EmptyState icon={<ShieldAlert className="size-8" />} title="You cannot change the catalog">
        Ask an owner or admin to add this item.
      </EmptyState>
    );
  }
  const { body } = await apiGet<{ data: ServiceCategory[] }>(
    '/catalog/categories',
    organization.id,
  );
  return (
    <>
      <PageHeader title="New item" />
      <ItemForm
        organizationId={organization.id}
        categories={body?.data ?? []}
        currency={organization.defaultCurrency}
      />
    </>
  );
}
