import type { Metadata } from 'next';
import { ShieldAlert } from 'lucide-react';
import type { Customer } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { requestFormOptions } from '../data';
import { RequestForm } from '../request-form';

export const metadata: Metadata = { title: 'New request' };

export default async function NewRequestPage({
  searchParams,
}: {
  searchParams: Promise<{ customerId?: string }>;
}) {
  const me = await requireMe('/app/requests/new');
  const organization = await requireActiveOrganization(me);
  const permissions = organization.membership.permissions;
  if (!permissions.includes('request.create')) {
    return (
      <EmptyState icon={<ShieldAlert className="size-8" />} title="You cannot create requests">
        Ask an owner, admin or dispatcher to log this request.
      </EmptyState>
    );
  }
  const { customerId } = await searchParams;
  const [options, customer] = await Promise.all([
    requestFormOptions(organization.id, permissions),
    customerId ? apiGet<Customer>(`/customers/${customerId}`, organization.id) : null,
  ]);
  return (
    <>
      <PageHeader title="New request" description="Log an enquiry so nothing gets lost." />
      <RequestForm
        organizationId={organization.id}
        categories={options.categories}
        assignees={options.assignees}
        initialCustomer={
          customer?.body && customer.body.status === 'active'
            ? { id: customer.body.id, name: customer.body.displayName }
            : null
        }
      />
    </>
  );
}
