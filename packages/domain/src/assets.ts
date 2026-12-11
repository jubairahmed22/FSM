/** JOB-008: equipment serviced at customer locations. */
export const ASSET_STATUSES = ['active', 'archived'] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];

export const ASSET_EVENT_TYPES = ['maintenance', 'repair', 'inspection', 'note'] as const;
export type AssetEventType = (typeof ASSET_EVENT_TYPES)[number];

export type WarrantyState = 'unknown' | 'active' | 'expiring' | 'expired';

/** Days before the end of a warranty when it counts as expiring. */
export const WARRANTY_EXPIRING_DAYS = 30;

/**
 * Where a warranty stands on a calendar date (both ISO dates in the organization's zone).
 * `expiring` while 30 days or fewer remain; the last covered day is the expiry date itself.
 */
export function warrantyState(expiresOn: string | null, today: string): WarrantyState {
  if (!expiresOn) return 'unknown';
  if (expiresOn < today) return 'expired';
  const days =
    (Date.parse(`${expiresOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000;
  return days <= WARRANTY_EXPIRING_DAYS ? 'expiring' : 'active';
}
