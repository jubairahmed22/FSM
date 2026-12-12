import type { Metadata } from 'next';
import { OfflineView } from './offline-view';

export const metadata: Metadata = { title: 'Offline' };

/**
 * TEC-007: the page the service worker opens when a field page cannot load. Its HTML carries no
 * customer data, so the device may keep it; the saved copy of the technician's work is read
 * from the device when it opens.
 */
export default function FieldOfflinePage() {
  return <OfflineView />;
}
