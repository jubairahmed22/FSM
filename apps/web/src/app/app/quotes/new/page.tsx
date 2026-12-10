import type { Metadata } from 'next';
import { ShieldAlert } from 'lucide-react';
import type { Customer, Request } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { quoteEditorOptions } from '../data';
import { QuoteEditor } from '../quote-editor';

export const metadata: Metadata = { title: 'New quote' };

export default async function NewQuotePage({
  searchParams,
}: {
  searchParams: Promise<{ customerId?: string; requestId?: string }>;
}) {
  const me = await requireMe('/app/quotes/new');
  const organization = await requireActiveOrganization(me);
  const permissions = organization.membership.permissions;
  if (!permissions.includes('quote.create')) {
    return (
      <EmptyState icon={<ShieldAlert className="size-8" />} title="You cannot create quotes">
        Ask an owner, admin or dispatcher to prepare this quote.
      </EmptyState>
    );
  }
  const { customerId, requestId } = await searchParams;
  const [options, customer, request] = await Promise.all([
    quoteEditorOptions(organization.id, permissions),
    customerId ? apiGet<Customer>(`/customers/${customerId}`, organization.id) : null,
    requestId && permissions.includes('request.convert')
      ? apiGet<Request>(`/requests/${requestId}`, organization.id)
      : null,
  ]);
  const r = request?.body;
  return (
    <>
      <PageHeader
        title="New quote"
        description={r ? `Quote for request ${r.number}.` : 'Price the work for your customer.'}
      />
      <QuoteEditor
        organizationId={organization.id}
        locale={organization.locale}
        currency={organization.defaultCurrency}
        defaultTaxRate={options.defaultTaxRate}
        catalog={options.catalog}
        request={
          r
            ? {
                id: r.id,
                number: r.number,
                title: r.title,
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
