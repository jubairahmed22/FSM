import type { Metadata } from 'next';
import Link from 'next/link';
import { Plus, ShieldAlert, Wrench } from 'lucide-react';
import type { CatalogItem, ServiceCategory } from '@fsm/contracts';
import { EmptyState, PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import {
  filterControl,
  formatMoney,
  primaryButton,
  secondaryButton,
  textLink,
} from '@/components/ui';
import { CategoryManager } from './category-manager';
import { ITEM_TYPE_LABELS } from './labels';

export const metadata: Metadata = { title: 'Services' };

type Search = { q?: string; categoryId?: string; type?: string; status?: string };

export default async function ServicesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireMe('/app/services');
  const organization = await requireActiveOrganization(me);
  const permissions = new Set(organization.membership.permissions);
  if (!permissions.has('service.read')) {
    return (
      <>
        <PageHeader title="Services" />
        <EmptyState
          icon={<ShieldAlert className="size-8" />}
          title="You do not have access to services"
        >
          Ask an owner or admin for access to the service catalog.
        </EmptyState>
      </>
    );
  }
  const canManage = permissions.has('service.manage');
  const search = await searchParams;
  const query = new URLSearchParams();
  for (const key of ['q', 'categoryId', 'type', 'status'] as const) {
    if (search[key]) query.set(key, search[key]!);
  }
  const [items, categories] = await Promise.all([
    apiGet<{ data: CatalogItem[] }>(`/catalog/items?${query}`, organization.id),
    apiGet<{ data: ServiceCategory[] }>('/catalog/categories', organization.id),
  ]);
  const filtered = Object.values(search).some(Boolean);
  const money = (v: string) =>
    formatMoney(v, organization.defaultCurrency, organization.locale, { unitPrice: true });

  return (
    <>
      <PageHeader
        title="Services"
        description="Reusable services, materials, fees and discounts for quotes and jobs."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link href="/app/services/price-books" className={secondaryButton}>
              Price books
            </Link>
            {canManage ? (
              <Link href="/app/services/new" className={primaryButton}>
                <Plus aria-hidden="true" className="size-4" />
                New item
              </Link>
            ) : null}
          </div>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
        <div className="min-w-0">
          <form
            role="search"
            aria-label="Services"
            action="/app/services"
            className="mb-4 flex flex-wrap items-end gap-3"
          >
            <label className="flex min-w-48 flex-1 flex-col gap-1 text-label font-medium">
              Search
              <input
                type="search"
                name="q"
                defaultValue={search.q}
                className="h-10 rounded-md border border-border-strong bg-surface px-3 text-body font-normal"
              />
            </label>
            <label className="flex flex-col gap-1 text-label font-medium">
              Category
              <select
                name="categoryId"
                defaultValue={search.categoryId ?? ''}
                className={filterControl}
              >
                <option value="">Any</option>
                {categories.body?.data.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-label font-medium">
              Type
              <select name="type" defaultValue={search.type ?? ''} className={filterControl}>
                <option value="">Any</option>
                {Object.entries(ITEM_TYPE_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-label font-medium">
              Status
              <select
                name="status"
                defaultValue={search.status ?? 'active'}
                className={filterControl}
              >
                <option value="active">Active</option>
                <option value="archived">Archived</option>
                <option value="all">All</option>
              </select>
            </label>
            <button type="submit" className={secondaryButton}>
              Apply
            </button>
            {filtered ? (
              <Link href="/app/services" className={`h-10 content-center ${textLink}`}>
                Clear filters
              </Link>
            ) : null}
          </form>

          {!items.body ? (
            <p role="alert" className="text-danger">
              Services could not be loaded. Reload to try again.
            </p>
          ) : items.body.data.length === 0 ? (
            <EmptyState
              icon={<Wrench className="size-8" />}
              title={filtered ? 'No items match' : 'No services yet'}
            >
              {filtered
                ? 'Try a different search or clear the filters.'
                : 'Add the services and materials you sell so quotes take seconds.'}
            </EmptyState>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border bg-surface">
              <table className="w-full text-left text-body">
                <caption className="sr-only">Catalog items</caption>
                <thead className="text-label text-secondary">
                  <tr>
                    <th scope="col" className="px-4 py-2 font-medium">
                      Name
                    </th>
                    <th scope="col" className="hidden px-4 py-2 font-medium sm:table-cell">
                      Type
                    </th>
                    <th scope="col" className="hidden px-4 py-2 font-medium md:table-cell">
                      Category
                    </th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">
                      Price
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {items.body.data.map((item) => (
                    <tr
                      key={item.id}
                      data-testid="catalog-row"
                      className="border-t border-border hover:bg-surface-muted"
                    >
                      <td className="px-4 py-2">
                        <Link
                          href={`/app/services/${item.id}`}
                          className="font-medium text-brand hover:underline"
                        >
                          {item.name}
                        </Link>
                        {item.status === 'archived' ? (
                          <span className="ml-2 text-caption text-secondary">(archived)</span>
                        ) : null}
                        <span className="block text-label text-secondary sm:hidden">
                          {ITEM_TYPE_LABELS[item.itemType]}
                        </span>
                      </td>
                      <td className="hidden px-4 py-2 text-label sm:table-cell">
                        {ITEM_TYPE_LABELS[item.itemType]}
                      </td>
                      <td className="hidden px-4 py-2 text-label md:table-cell">
                        {item.categoryName ?? '—'}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {item.itemType === 'discount' ? '−' : ''}
                        {money(item.unitPrice)}
                        <span className="text-label text-secondary"> / {item.unit}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <CategoryManager
          organizationId={organization.id}
          categories={categories.body?.data ?? []}
          canManage={canManage}
        />
      </div>
    </>
  );
}
