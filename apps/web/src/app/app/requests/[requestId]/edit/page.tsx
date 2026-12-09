import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ShieldAlert } from 'lucide-react';
import type { Request } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { requestFormOptions } from '../../data';
import { RequestForm } from '../../request-form';

export const metadata: Metadata = { title: 'Edit request' };

export default async function EditRequestPage({
  params,
}: {
  params: Promise<{ requestId: string }>;
}) {
  const { requestId } = await params;
  const me = await requireMe(`/app/requests/${requestId}/edit`);
  const organization = await requireActiveOrganization(me);
  const permissions = organization.membership.permissions;
  if (!permissions.includes('request.update')) {
    return (
      <EmptyState icon={<ShieldAlert className="size-8" />} title="You cannot edit requests">
        Ask an owner, admin or dispatcher to make this change.
      </EmptyState>
    );
  }
  const [request, options] = await Promise.all([
    apiGet<Request>(`/requests/${requestId}`, organization.id),
    requestFormOptions(organization.id, permissions),
  ]);
  if (!request.body) notFound();
  return (
    <>
      <PageHeader title={`Edit ${request.body.number}`} />
      <RequestForm
        organizationId={organization.id}
        categories={options.categories}
        assignees={options.assignees}
        request={request.body}
      />
    </>
  );
}
