import Link from 'next/link';
import { Wrench } from 'lucide-react';
import type { Asset } from '@fsm/contracts';
import { EmptyState } from '@fsm/design-system';
import { apiGet } from '@/lib/api';
import { assetSubtitle, WarrantyBadge } from './status';

/** JOB-008: equipment matching a filter, linking to each item's history. */
export async function AssetList({
  organizationId,
  query,
  emptyText,
  showLocation = true,
}: {
  organizationId: string;
  query: Record<string, string>;
  emptyText: string;
  showLocation?: boolean;
}) {
  const { body } = await apiGet<{ data: Asset[] }>(
    `/assets?${new URLSearchParams(query).toString()}`,
    organizationId,
  );
  if (!body) {
    return (
      <p role="alert" className="text-danger">
        Equipment could not be loaded.
      </p>
    );
  }
  if (body.data.length === 0) {
    return (
      <EmptyState icon={<Wrench className="size-8" />} title="No equipment yet">
        {emptyText}
      </EmptyState>
    );
  }
  return (
    <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
      {body.data.map((a) => (
        <li
          key={a.id}
          data-testid="asset-row"
          className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
        >
          <div>
            <Link href={`/app/assets/${a.id}`} className="font-medium text-brand hover:underline">
              {a.name}
            </Link>
            {a.category ? (
              <span className="ml-2 text-caption text-secondary">{a.category}</span>
            ) : null}
            <p className="text-label text-secondary">
              {[assetSubtitle(a), showLocation ? a.serviceLocation.label : '']
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <WarrantyBadge asset={a} />
        </li>
      ))}
    </ul>
  );
}
