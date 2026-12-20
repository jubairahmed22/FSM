import { HydrationGate } from '@/components/hydration-gate';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Bell, Briefcase, CalendarCheck, UserRound } from 'lucide-react';
import { requireMe } from '@/lib/api';
import { FieldRuntime, FieldSignOut, SyncStatus } from './field-runtime';

export const metadata: Metadata = {
  title: { default: 'Today', template: '%s · FSM Field' },
  manifest: '/manifest.webmanifest',
  icons: { icon: '/icon.svg', apple: '/icon.svg' },
  appleWebApp: { capable: true, title: 'FSM Field', statusBarStyle: 'default' },
};

const TABS = [
  { label: 'Today', href: '/field/today', icon: CalendarCheck, available: true },
  { label: 'Jobs', href: '/field/jobs', icon: Briefcase, available: false },
  { label: 'Alerts', href: '/field/notifications', icon: Bell, available: false },
  { label: 'Profile', href: '/field/profile', icon: UserRound, available: false },
];

/**
 * Technician workspace: mobile-first, opens to Today, bottom navigation with large touch targets
 * near the thumb (PRD 14.1). Installable; changes are queued on the device and the header always
 * shows whether anything is waiting to sync (TEC-006).
 */
export default async function FieldLayout({ children }: { children: React.ReactNode }) {
  await requireMe('/field/today');
  return (
    <div className="mx-auto flex min-h-dvh max-w-lg flex-col bg-background">
      <header className="sticky top-0 z-10 flex h-14 items-center border-b border-border bg-surface px-4">
        <span className="font-semibold text-brand">FSM Field</span>
        <SyncStatus />
        <FieldSignOut />
      </header>
      <FieldRuntime />
      <main id="main" className="flex-1 px-4 py-4 pb-24">
        <HydrationGate>{children}</HydrationGate>
      </main>
      <nav
        aria-label="Field"
        className="fixed inset-x-0 bottom-0 mx-auto flex max-w-lg border-t border-border bg-surface pb-[env(safe-area-inset-bottom)]"
      >
        {TABS.map(({ label, href, icon: Icon, available }) =>
          available ? (
            <Link
              key={href}
              href={href}
              aria-current="page"
              className="flex min-h-[var(--fsm-touch-target)] flex-1 flex-col items-center justify-center gap-0.5 py-2 text-caption font-medium text-brand"
            >
              <Icon aria-hidden="true" className="size-5" />
              {label}
            </Link>
          ) : (
            <span
              key={href}
              role="link"
              aria-disabled="true"
              tabIndex={0}
              title={`${label} is not available yet (planned in EPIC-09).`}
              className="flex min-h-[var(--fsm-touch-target)] flex-1 cursor-not-allowed flex-col items-center justify-center gap-0.5 py-2 text-caption text-secondary opacity-60"
            >
              <Icon aria-hidden="true" className="size-5" />
              {label}
              <span className="sr-only"> (not available yet)</span>
            </span>
          ),
        )}
      </nav>
    </div>
  );
}
