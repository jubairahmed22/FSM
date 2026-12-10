import type { Metadata } from 'next';
import Link from 'next/link';
import { ShieldAlert } from 'lucide-react';
import type { Customer } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { ProjectForm } from './project-form';

export const metadata: Metadata = { title: 'New project' };

export default async function NewProjectPage({
  searchParams,
}: {
  searchParams: Promise<{ customerId?: string }>;
}) {
  const me = await requireMe('/app/projects/new');
  const organization = await requireActiveOrganization(me);
  if (!organization.membership.permissions.includes('project.manage')) {
    return (
      <EmptyState icon={<ShieldAlert className="size-8" />} title="You cannot create projects">
        Ask an owner, admin or dispatcher to create this project.
      </EmptyState>
    );
  }
  const { customerId } = await searchParams;
  const customer = customerId
    ? (await apiGet<Customer>(`/customers/${customerId}`, organization.id)).body
    : null;
  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-2 text-label">
        <Link href="/app/projects" className="text-brand underline">
          Projects
        </Link>
      </nav>
      <PageHeader
        title="New project"
        description="For inspections, warranty work or site records. Jobs get a project automatically."
      />
      <ProjectForm
        organizationId={organization.id}
        initialCustomer={customer ? { id: customer.id, name: customer.displayName } : null}
      />
    </>
  );
}
