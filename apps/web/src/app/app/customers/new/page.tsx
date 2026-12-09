import type { Metadata } from 'next';
import { ShieldAlert } from 'lucide-react';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { requireActiveOrganization, requireMe } from '@/lib/api';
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
  return (
    <>
      <PageHeader title="New customer" />
      <CustomerForm
        organizationId={organization.id}
        mode={{ kind: 'create', defaultCountry: organization.countryCode }}
      />
    </>
  );
}
