import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { AssetDetail } from '@fsm/contracts';
import { PageHeader } from '@fsm/design-system';
import { apiGet, requireActiveOrganization, requireMe } from '@/lib/api';
import { AssetForm } from '../../asset-form';

export const metadata: Metadata = { title: 'Edit equipment' };

export default async function EditAssetPage({ params }: { params: Promise<{ assetId: string }> }) {
  const { assetId } = await params;
  const me = await requireMe(`/app/assets/${assetId}/edit`);
  const organization = await requireActiveOrganization(me);
  const { body: asset } = await apiGet<AssetDetail>(`/assets/${assetId}`, organization.id);
  if (!asset) notFound();
  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-2 text-label">
        <Link href={`/app/assets/${asset.id}`} className="text-brand underline">
          {asset.name}
        </Link>
      </nav>
      <PageHeader title={`Edit ${asset.name}`} description={asset.serviceLocation.label} />
      <AssetForm organizationId={organization.id} asset={asset} />
    </>
  );
}
