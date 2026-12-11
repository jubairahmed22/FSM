import type { Metadata } from 'next';
import { ShieldAlert } from 'lucide-react';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { requireActiveOrganization, requireMe } from '@/lib/api';
import { CustomerImport } from './import-client';

export const metadata: Metadata = { title: 'Import customers' };

export default async function ImportCustomersPage() {
  const me = await requireMe('/app/customers/import');
  const organization = await requireActiveOrganization(me);
  if (!organization.membership.permissions.includes('customer.create')) {
    return (
      <EmptyState icon={<ShieldAlert className="size-8" />} title="You cannot import customers">
        Ask an owner, admin or dispatcher to import your customer list.
      </EmptyState>
    );
  }
  return (
    <>
      <PageHeader
        title="Import customers"
        description="Bring your customer list over from a spreadsheet. Nothing is saved until you import."
      />
      <CustomerImport organizationId={organization.id} />
    </>
  );
}
