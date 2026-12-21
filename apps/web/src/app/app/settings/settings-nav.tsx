'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const MANAGE = 'organization.settings.manage';

/** Each tab with the permission its page needs; null means every member (read-only or personal). */
const TABS: { href: string; label: string; permission: string | null }[] = [
  { href: '/app/settings/business', label: 'Business', permission: null },
  { href: '/app/settings/branches', label: 'Branches', permission: MANAGE },
  { href: '/app/settings/request-forms', label: 'Online form', permission: MANAGE },
  {
    href: '/app/settings/checklists',
    label: 'Checklists',
    permission: 'checklist.template.manage',
  },
  { href: '/app/settings/custom-fields', label: 'Custom fields', permission: MANAGE },
  { href: '/app/settings/job-statuses', label: 'Job statuses', permission: MANAGE },
  { href: '/app/settings/roles', label: 'Roles', permission: 'users.read' },
  { href: '/app/settings/notifications', label: 'Notifications', permission: null },
  { href: '/app/settings/webhooks', label: 'Webhooks', permission: 'integrations.manage' },
  { href: '/app/settings/audit', label: 'Audit log', permission: 'audit.read' },
];

/** Settings sections; a member sees only the ones they can open. */
export function SettingsNav({ permissions }: { permissions: readonly string[] }) {
  const pathname = usePathname();
  const tabs = TABS.filter((t) => t.permission === null || permissions.includes(t.permission));
  return (
    <nav
      aria-label="Settings"
      className="-mx-4 flex gap-1 overflow-x-auto border-b border-border px-4 md:mx-0 md:px-0"
    >
      {tabs.map((tab) => {
        const current = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={current ? 'page' : undefined}
            className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2 text-label font-medium ${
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
