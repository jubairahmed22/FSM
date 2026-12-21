'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Bell, Briefcase, CalendarCheck, UserRound } from 'lucide-react';
import { UnreadBadge, useUnreadAlerts } from '@/components/alerts';

const TABS = [
  { label: 'Today', href: '/field/today', icon: CalendarCheck },
  { label: 'Jobs', href: '/field/jobs', icon: Briefcase },
  { label: 'Alerts', href: '/field/notifications', icon: Bell },
  { label: 'Profile', href: '/field/profile', icon: UserRound },
] as const;

/**
 * Bottom navigation near the thumb with large targets (PRD 14.1). A visit opened from Today or
 * Jobs keeps no tab highlighted, so the way back is the tab the technician chooses.
 */
export function FieldTabs({ organizationId }: { organizationId: string }) {
  const pathname = usePathname();
  const unread = useUnreadAlerts(organizationId);
  return (
    <nav
      aria-label="Field"
      className="fixed inset-x-0 bottom-0 mx-auto flex max-w-lg border-t border-border bg-surface pb-[env(safe-area-inset-bottom)]"
    >
      {TABS.map(({ label, href, icon: Icon }) => {
        const current = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link
            key={href}
            href={href}
            aria-current={current ? 'page' : undefined}
            className={`flex min-h-[var(--fsm-touch-target)] flex-1 flex-col items-center justify-center gap-0.5 py-2 text-caption font-medium ${
              current ? 'text-brand' : 'text-secondary hover:text-primary'
            }`}
          >
            <span className="relative">
              <Icon aria-hidden="true" className="size-5" />
              {href === '/field/notifications' ? (
                <UnreadBadge count={unread} className="absolute -right-3 -top-1.5" />
              ) : null}
            </span>
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
