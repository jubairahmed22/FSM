import type { CatalogItem } from '@fsm/contracts';

export const ITEM_TYPE_LABELS: Record<CatalogItem['itemType'], string> = {
  service: 'Service / labour',
  material: 'Product / material',
  fee: 'Fee',
  discount: 'Discount',
};
