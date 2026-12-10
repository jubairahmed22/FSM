import type { Metadata } from 'next';
import { ShieldAlert } from 'lucide-react';
import type { Customer } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { quoteEditorOptions } from '../../quotes/data';
import { InvoiceEditor } from '../invoice-editor';

export const metadata: Metadata = { title: 'New invoice' };

export default async function NewInvoicePage({
  searchParams,
}: {
  searchParams: Promise<{ customerId?: string }>;
}) {
  const me = await requireMe('/app/invoices/new');
  const organization = await requireActiveOrganization(me);
  const permissions = organization.membership.permissions;
  if (!permissions.includes('invoice.create')) {
    return (
      <EmptyState icon={<ShieldAlert className="size-8" />} title="You cannot create invoices">
        Ask an owner, admin or finance user to prepare this invoice.
      </EmptyState>
    );
  }
  const { customerId } = await searchParams;
  const [options, customer] = await Promise.all([
    quoteEditorOptions(organization.id, permissions),
    customerId ? apiGet<Customer>(`/customers/${customerId}`, organization.id) : null,
  ]);
  return (
    <>
      <PageHeader
        title="New invoice"
        description="To bill a job, create the invoice from the job’s page instead."
      />
      <InvoiceEditor
        organizationId={organization.id}
        locale={organization.locale}
        currency={organization.defaultCurrency}
        defaultTaxRate={options.defaultTaxRate}
        catalog={options.catalog}
        initialCustomer={
          customer?.body && customer.body.status === 'active'
            ? { id: customer.body.id, name: customer.body.displayName }
            : null
        }
      />
    </>
  );
}
