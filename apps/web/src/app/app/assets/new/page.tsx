import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ShieldAlert } from 'lucide-react';
import type { Customer } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { AssetForm } from '../asset-form';

export const metadata: Metadata = { title: 'Add equipment' };

export default async function NewAssetPage({
  searchParams,
}: {
  searchParams: Promise<{ customerId?: string; locationId?: string }>;
}) {
  const me = await requireMe('/app/assets/new');
  const organization = await requireActiveOrganization(me);
  if (!organization.membership.permissions.includes('customer.update')) {
    return (
      <EmptyState icon={<ShieldAlert className="size-8" />} title="You cannot add equipment">
        Ask an owner, admin or dispatcher to add it.
      </EmptyState>
    );
  }
  const { customerId, locationId } = await searchParams;
  if (!customerId) notFound();
  const { body: customer } = await apiGet<Customer>(`/customers/${customerId}`, organization.id);
  if (!customer) notFound();
  const locations = customer.locations
    .filter((l) => l.status === 'active')
    .map((l) => ({
      id: l.id,
      label: [l.name, l.line1, l.city].filter(Boolean).join(', '),
    }));
  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-2 text-label">
        <Link href={`/app/customers/${customer.id}?tab=equipment`} className="text-brand underline">
          {customer.displayName}
        </Link>
      </nav>
      <PageHeader
        title="Add equipment"
        description="Equipment belongs to a service location, so its history follows the place."
      />
      {locations.length === 0 ? (
        <p className="text-secondary">Add an active service location for this customer first.</p>
      ) : (
        <AssetForm
          organizationId={organization.id}
          locations={locations}
          defaultLocationId={locationId}
        />
      )}
    </>
  );
}
