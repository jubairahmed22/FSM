import 'server-only';
import type { BusinessSettings, CatalogItem } from '@fsm/contracts';
import { apiGet } from '@/lib/api';

/** Catalog items to add as lines and the organization's default tax rate. */
export async function quoteEditorOptions(organizationId: string, permissions: readonly string[]) {
  const [catalog, settings] = await Promise.all([
    permissions.includes('service.read')
      ? apiGet<{ data: CatalogItem[] }>('/catalog/items', organizationId)
      : Promise.resolve({ body: null }),
    apiGet<BusinessSettings>('/settings/business', organizationId),
  ]);
  return {
    catalog: catalog.body?.data ?? [],
    defaultTaxRate: settings.body?.defaultTaxRate ?? '0',
  };
}
