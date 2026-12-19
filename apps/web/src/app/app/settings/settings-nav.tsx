'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const TABS = [
  { href: '/app/settings/business', label: 'Business' },
  { href: '/app/settings/branches', label: 'Branches' },
  { href: '/app/settings/request-forms', label: 'Online form' },
  { href: '/app/settings/checklists', label: 'Checklists' },
  { href: '/app/settings/custom-fields', label: 'Custom fields' },
  { href: '/app/settings/job-statuses', label: 'Job statuses' },
  { href: '/app/settings/roles', label: 'Roles' },
  { href: '/app/settings/notifications', label: 'Notifications' },
  { href: '/app/settings/webhooks', label: 'Webhooks' },
  { href: '/app/settings/audit', label: 'Audit log' },
];

export function SettingsNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Settings" className="flex gap-1 border-b border-border">
      {TABS.map((tab) => {
        const current = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={current ? 'page' : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-label font-medium ${
              current
                ? 'border-brand text-brand'
                : 'border-transparent text-secondary hover:text-primary'
            }`}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
