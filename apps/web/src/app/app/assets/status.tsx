import { Archive, ShieldAlert, ShieldCheck, ShieldOff } from 'lucide-react';
import type { Asset } from '@fsm/contracts';
import { StatusBadge, type StatusTone } from '@fsm/design-system';

export const ASSET_EVENT_LABELS = {
  maintenance: 'Maintenance',
  repair: 'Repair',
  inspection: 'Inspection',
  note: 'Note',
} as const;

const WARRANTY: Record<
  Exclude<Asset['warranty'], 'unknown'>,
  { tone: StatusTone; icon: React.ReactNode; label: string }
> = {
  active: { tone: 'success', icon: <ShieldCheck />, label: 'Under warranty' },
  expiring: { tone: 'warning', icon: <ShieldAlert />, label: 'Warranty ending soon' },
  expired: { tone: 'neutral', icon: <ShieldOff />, label: 'Warranty ended' },
};

/** JOB-008: warranty state on the organization's calendar; nothing when no date is known. */
export function WarrantyBadge({ asset }: { asset: Pick<Asset, 'warranty' | 'status'> }) {
  if (asset.status === 'archived') {
    return (
      <StatusBadge tone="neutral" icon={<Archive />}>
        Archived
      </StatusBadge>
    );
  }
  if (asset.warranty === 'unknown') return null;
  const s = WARRANTY[asset.warranty];
  return (
    <StatusBadge tone={s.tone} icon={s.icon}>
      {s.label}
    </StatusBadge>
  );
}

/** "Thermo X30 · SN-123" from whatever is known. */
export function assetSubtitle(a: Pick<Asset, 'manufacturer' | 'model' | 'serialNumber'>) {
  const make = [a.manufacturer, a.model].filter(Boolean).join(' ');
  return [make, a.serialNumber ? `Serial ${a.serialNumber}` : ''].filter(Boolean).join(' · ');
}
