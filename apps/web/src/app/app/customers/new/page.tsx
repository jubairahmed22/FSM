import type { Metadata } from 'next';
import { ShieldAlert } from 'lucide-react';
import { EmptyState, PageHeader } from '@fsm/design-system';
import type { Branch, CustomField } from '@fsm/contracts';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { CustomerForm } from '../customer-form';

export const metadata: Metadata = { title: 'New customer' };

export default async function NewCustomerPage() {
  const me = await requireMe('/app/customers/new');
  const organization = await requireActiveOrganization(me);
  if (!organization.membership.permissions.includes('customer.create')) {
    return (
      <EmptyState icon={<ShieldAlert className="size-8" />} title="You cannot create customers">
        Ask an owner, admin or dispatcher to add this customer.
      </EmptyState>
    );
  }
  const [branches, fields] = await Promise.all([
    apiGet<{ data: Branch[] }>('/branches', organization.id),
    apiGet<{ data: CustomField[] }>('/custom-fields?entity=customer', organization.id),
  ]);
  return (
    <>
      <PageHeader title="New customer" />
      <CustomerForm
        organizationId={organization.id}
        mode={{
          kind: 'create',
          defaultCountry: organization.countryCode,
          branches: (branches.body?.data ?? []).map(({ id, name }) => ({ id, name })),
        }}
        customFields={fields.body?.data ?? []}
      />
    </>
  );
}
