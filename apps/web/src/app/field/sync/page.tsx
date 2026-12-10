import type { Metadata } from 'next';
import { SyncList } from './sync-list';

export const metadata: Metadata = { title: 'Sync' };

/** TEC-006: everything saved on this device and not yet accepted by the server. */
export default function FieldSyncPage() {
  return (
    <>
      <h1 className="mb-1 text-title font-semibold">Sync</h1>
      <p className="mb-4 text-caption text-secondary">
        Changes are saved on this device first and sent in order when there is a connection. Nothing
        is removed from this list until the server has accepted it.
      </p>
      <SyncList />
    </>
  );
}
