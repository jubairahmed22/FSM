import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { CatalogItem, ServiceCategory } from '@fsm/contracts';
import { PageHeader } from '@fsm/design-system';
import { formatMoney } from '@/components/ui';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { ItemForm } from '../item-form';
import { ITEM_TYPE_LABELS } from '../labels';

export const metadata: Metadata = { title: 'Service item' };

export default async function ItemPage({ params }: { params: Promise<{ itemId: string }> }) {
  const { itemId } = await params;
  const me = await requireMe(`/app/services/${itemId}`);
  const organization = await requireActiveOrganization(me);
  const [item, categories] = await Promise.all([
    apiGet<CatalogItem>(`/catalog/items/${itemId}`, organization.id),
    apiGet<{ data: ServiceCategory[] }>('/catalog/categories', organization.id),
  ]);
  if (!item.body) notFound();
  const canManage = organization.membership.permissions.includes('service.manage');
  const i = item.body;

  return (
    <>
      <PageHeader
        title={i.name}
        description={`${ITEM_TYPE_LABELS[i.itemType]}${i.status === 'archived' ? ' · archived' : ''}`}
      />
      {canManage ? (
        <ItemForm
          organizationId={organization.id}
          categories={categories.body?.data ?? []}
          item={i}
          currency={organization.defaultCurrency}
        />
      ) : (
        <dl className="grid max-w-xl grid-cols-[10rem_1fr] gap-2 rounded-lg border border-border bg-surface p-4 text-body">
          <dt className="text-secondary">Price</dt>
          <dd>
            {formatMoney(i.unitPrice, organization.defaultCurrency, organization.locale, {
              unitPrice: true,
            })}{' '}
            / {i.unit}
          </dd>
          <dt className="text-secondary">Category</dt>
          <dd>{i.categoryName ?? '—'}</dd>
          <dt className="text-secondary">Tax</dt>
          <dd>{i.taxTreatment === 'taxable' ? 'Taxable' : 'Tax exempt'}</dd>
          <dt className="text-secondary">Description</dt>
          <dd className="whitespace-pre-line">{i.description || '—'}</dd>
        </dl>
      )}
    </>
  );
}
