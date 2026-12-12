import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ShieldAlert } from 'lucide-react';
import type { Customer, CustomField } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { CustomerForm } from '../../customer-form';

export const metadata: Metadata = { title: 'Edit customer' };

export default async function EditCustomerPage({
  params,
}: {
  params: Promise<{ customerId: string }>;
}) {
  const { customerId } = await params;
  const me = await requireMe(`/app/customers/${customerId}/edit`);
  const organization = await requireActiveOrganization(me);
  if (!organization.membership.permissions.includes('customer.update')) {
    return (
      <EmptyState icon={<ShieldAlert className="size-8" />} title="You cannot edit customers">
        Ask an owner, admin or dispatcher to make this change.
      </EmptyState>
    );
  }
  const [{ body }, fields] = await Promise.all([
    apiGet<Customer>(`/customers/${encodeURIComponent(customerId)}`, organization.id),
    apiGet<{ data: CustomField[] }>('/custom-fields?entity=customer', organization.id),
  ]);
  if (!body) notFound();
  return (
    <>
      <PageHeader title={`Edit ${body.displayName}`} />
      <CustomerForm
        organizationId={organization.id}
        mode={{ kind: 'edit', customer: body }}
        customFields={fields.body?.data ?? []}
      />
    </>
  );
}
