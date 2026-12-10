import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ShieldAlert } from 'lucide-react';
import type { Invoice } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { quoteEditorOptions } from '../../../quotes/data';
import { InvoiceEditor } from '../../invoice-editor';

export const metadata: Metadata = { title: 'Edit invoice' };

export default async function EditInvoicePage({
  params,
}: {
  params: Promise<{ invoiceId: string }>;
}) {
  const { invoiceId } = await params;
  const me = await requireMe(`/app/invoices/${invoiceId}/edit`);
  const organization = await requireActiveOrganization(me);
  const permissions = organization.membership.permissions;
  if (!permissions.includes('invoice.create')) {
    return (
      <EmptyState icon={<ShieldAlert className="size-8" />} title="You cannot edit invoices">
        Ask an owner, admin or finance user to change this invoice.
      </EmptyState>
    );
  }
  const [{ body: invoice }, options] = await Promise.all([
    apiGet<Invoice>(`/invoices/${invoiceId}`, organization.id),
    quoteEditorOptions(organization.id, permissions),
  ]);
  if (!invoice) notFound();
  if (!invoice.allowedActions.includes('edit')) redirect(`/app/invoices/${invoice.id}`);
  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-2 text-label">
        <Link href="/app/invoices" className="text-brand underline">
          Invoices
        </Link>{' '}
        /{' '}
        <Link href={`/app/invoices/${invoice.id}`} className="text-brand underline">
          {invoice.number}
        </Link>
      </nav>
      <PageHeader title={`Edit ${invoice.number}`} />
      <InvoiceEditor
        organizationId={organization.id}
        locale={organization.locale}
        currency={invoice.currency}
        defaultTaxRate={options.defaultTaxRate}
        catalog={options.catalog}
        invoice={invoice}
      />
    </>
  );
}
