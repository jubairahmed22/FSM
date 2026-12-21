import type { Metadata } from 'next';
import { DisplayFormatProvider } from '@/components/display-format';
import { FeedbackProvider } from '@/components/feedback';
import { requireActiveOrganization, requireMe } from '@/lib/api';
import { displayFormatOf } from '@/lib/format';
import { FieldRuntime, SyncStatus } from './field-runtime';
import { FieldTabs } from './field-tabs';

export const metadata: Metadata = {
  title: { default: 'Today', template: '%s · FSM Field' },
  manifest: '/manifest.webmanifest',
  icons: { icon: '/icon.svg', apple: '/icon.svg' },
  appleWebApp: { capable: true, title: 'FSM Field', statusBarStyle: 'default' },
};

/**
 * Technician workspace: mobile-first, opens to Today, bottom navigation with large touch targets
 * near the thumb (PRD 14.1). Installable; changes are queued on the device and the header always
 * shows whether anything is waiting to sync (TEC-006).
 */
export default async function FieldLayout({ children }: { children: React.ReactNode }) {
  const me = await requireMe('/field/today');
  const organization = await requireActiveOrganization(me);
  return (
    <DisplayFormatProvider value={displayFormatOf(organization)}>
      <FeedbackProvider aboveTabs>
        <div className="mx-auto flex min-h-dvh max-w-lg flex-col bg-background">
          <header className="sticky top-0 z-10 flex h-14 items-center border-b border-border bg-surface px-4">
            <span className="font-semibold text-brand">FSM Field</span>
            <SyncStatus />
          </header>
          <FieldRuntime />
          <main id="main" className="flex-1 px-4 py-4 pb-24">
            {children}
          </main>
          <FieldTabs organizationId={organization.id} />
        </div>
      </FeedbackProvider>
    </DisplayFormatProvider>
  );
}
