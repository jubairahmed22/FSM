import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ShieldAlert } from 'lucide-react';
import type { Quote } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { quoteEditorOptions } from '../../data';
import { QuoteEditor } from '../../quote-editor';

export const metadata: Metadata = { title: 'Edit quote' };

export default async function EditQuotePage({ params }: { params: Promise<{ quoteId: string }> }) {
  const { quoteId } = await params;
  const me = await requireMe(`/app/quotes/${quoteId}/edit`);
  const organization = await requireActiveOrganization(me);
  const permissions = organization.membership.permissions;
  if (!permissions.includes('quote.create')) {
    return (
      <EmptyState icon={<ShieldAlert className="size-8" />} title="You cannot edit quotes">
        Ask an owner, admin or dispatcher to change this quote.
      </EmptyState>
    );
  }
  const [{ body: quote }, options] = await Promise.all([
    apiGet<Quote>(`/quotes/${quoteId}`, organization.id),
    quoteEditorOptions(organization.id, permissions),
  ]);
  if (!quote) notFound();
  if (quote.status !== 'draft') redirect(`/app/quotes/${quote.id}`);
  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-2 text-label">
        <Link href="/app/quotes" className="text-brand underline">
          Quotes
        </Link>{' '}
        /{' '}
        <Link href={`/app/quotes/${quote.id}`} className="text-brand underline">
          {quote.number}
        </Link>
      </nav>
      <PageHeader title={`Edit ${quote.number}`} />
      <QuoteEditor
        organizationId={organization.id}
        locale={organization.locale}
        currency={quote.currency}
        defaultTaxRate={options.defaultTaxRate}
        catalog={options.catalog}
        quote={quote}
      />
    </>
  );
}
