import type { Metadata } from 'next';
import { ShieldAlert } from 'lucide-react';
import type { Customer, CustomField, Request } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { quoteEditorOptions } from '../../quotes/data';
import { JobEditor } from '../job-editor';

export const metadata: Metadata = { title: 'New job' };

export default async function NewJobPage({
  searchParams,
}: {
  searchParams: Promise<{ customerId?: string; requestId?: string }>;
}) {
  const me = await requireMe('/app/jobs/new');
  const organization = await requireActiveOrganization(me);
  const permissions = organization.membership.permissions;
  if (!permissions.includes('job.create')) {
    return (
      <EmptyState icon={<ShieldAlert className="size-8" />} title="You cannot create jobs">
        Ask an owner, admin or dispatcher to create this job.
      </EmptyState>
    );
  }
  const { customerId, requestId } = await searchParams;
  const [options, customer, request, fields] = await Promise.all([
    quoteEditorOptions(organization.id, permissions),
    customerId ? apiGet<Customer>(`/customers/${customerId}`, organization.id) : null,
    requestId && permissions.includes('request.convert')
      ? apiGet<Request>(`/requests/${requestId}`, organization.id)
      : null,
    apiGet<{ data: CustomField[] }>('/custom-fields?entity=job', organization.id),
  ]);
  const r = request?.body;
  return (
    <>
      <PageHeader
        title="New job"
        description={
          r ? `Job for request ${r.number}. The request will be marked converted.` : undefined
        }
      />
      <JobEditor
        organizationId={organization.id}
        locale={organization.locale}
        currency={organization.defaultCurrency}
        defaultTaxRate={options.defaultTaxRate}
        catalog={options.catalog}
        customFields={fields.body?.data ?? []}
        request={
          r
            ? {
                id: r.id,
                number: r.number,
                title: r.title,
                description: r.description,
                customer: r.customer,
                serviceLocationId: r.serviceLocation?.id ?? null,
              }
            : null
        }
        initialCustomer={
          customer?.body && customer.body.status === 'active'
            ? { id: customer.body.id, name: customer.body.displayName }
            : null
        }
      />
    </>
  );
}
