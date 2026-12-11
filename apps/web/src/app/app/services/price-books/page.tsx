import type { Metadata } from 'next';
import Link from 'next/link';
import { ShieldAlert } from 'lucide-react';
import type { Branch, CatalogItem, PriceBook } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { PriceBookManager } from './price-book-manager';

export const metadata: Metadata = { title: 'Price books' };

/** CAT-005: alternative catalog prices by customer segment and effective dates. */
export default async function PriceBooksPage() {
  const me = await requireMe('/app/services/price-books');
  const organization = await requireActiveOrganization(me);
  const permissions = new Set(organization.membership.permissions);
  if (!permissions.has('service.read')) {
    return (
      <EmptyState icon={<ShieldAlert className="size-8" />} title="You do not have access">
        Ask an owner or admin for access to the service catalog.
      </EmptyState>
    );
  }
  const [books, items, branches] = await Promise.all([
    apiGet<{ data: PriceBook[] }>('/catalog/price-books', organization.id),
    apiGet<{ data: CatalogItem[] }>('/catalog/items', organization.id),
    apiGet<{ data: Branch[] }>('/branches', organization.id),
  ]);
  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-2 text-label">
        <Link href="/app/services" className="text-brand underline">
          Services
        </Link>
      </nav>
      <PageHeader
        title="Price books"
        description="Different prices for a customer segment (a customer tag), a branch or a period. The most specific book that lists an item sets its price; otherwise the catalog price applies. Quotes keep the price they were saved with."
      />
      <PriceBookManager
        organizationId={organization.id}
        currency={organization.defaultCurrency}
        locale={organization.locale}
        books={books.body?.data ?? []}
        items={items.body?.data ?? []}
        branches={(branches.body?.data ?? []).map(({ id, name }) => ({ id, name }))}
        canManage={permissions.has('service.manage')}
      />
    </>
  );
}
