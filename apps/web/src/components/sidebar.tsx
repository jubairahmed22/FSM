'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { useEffect, useState } from 'react';
import { OFFICE_NAV, unavailableReason } from '@/lib/navigation';

const STORAGE_KEY = 'fsm.sidebar.collapsed';

/** Collapsible, workflow-grouped navigation that remembers the user's preference (PRD 4.3). */
export function Sidebar() {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    // Read after hydration so server and first client render match.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCollapsed(window.localStorage.getItem(STORAGE_KEY) === 'true');
  }, []);

  const toggle = () => {
    setCollapsed((value) => {
      window.localStorage.setItem(STORAGE_KEY, String(!value));
      return !value;
    });
  };

  return (
    <nav
      aria-label="Main"
      data-collapsed={collapsed}
      className={`hidden shrink-0 flex-col border-r border-border bg-surface md:flex ${collapsed ? 'w-16' : 'w-60'}`}
    >
      <div className="flex h-14 items-center justify-between border-b border-border px-3">
        {!collapsed ? (
          <span className="px-1 text-title-sm font-semibold text-brand">FSM</span>
        ) : null}
        <button
          type="button"
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
          className="inline-flex size-9 items-center justify-center rounded-md text-secondary hover:bg-surface-muted"
        >
          {collapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
        </button>
      </div>
      <div className="flex-1 overflow-y-auto px-2 py-3">
        {OFFICE_NAV.map((group) => (
          <div key={group.label} className="mb-3">
            {!collapsed ? (
              <p className="px-2 pb-1 text-caption font-medium uppercase tracking-wide text-secondary">
                {group.label}
              </p>
            ) : null}
            <ul>
              {group.items.map((item) => {
                const Icon = item.icon;
                // A section stays highlighted on its sub-pages, e.g. Settings on /app/settings/audit.
                const section = item.href.split('/').slice(0, 3).join('/');
                const current = pathname === section || pathname.startsWith(`${section}/`);
                const base = 'flex h-9 items-center gap-3 rounded-md px-2 text-label font-medium';
                if (!item.available) {
                  return (
                    <li key={item.href}>
                      <span
                        role="link"
                        aria-disabled="true"
                        tabIndex={0}
                        title={unavailableReason(item)}
                        className={`${base} cursor-not-allowed text-secondary opacity-60`}
                      >
                        <Icon aria-hidden="true" className="size-4 shrink-0" />
                        {!collapsed ? (
                          <>
                            <span className="flex-1">{item.label}</span>
                            <span aria-hidden="true" className="text-caption font-normal">
                              Soon
                            </span>
                            <span className="sr-only">{` — ${unavailableReason(item)}`}</span>
                          </>
                        ) : (
                          <span className="sr-only">{unavailableReason(item)}</span>
                        )}
                      </span>
                    </li>
                  );
                }
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={current ? 'page' : undefined}
                      className={`${base} ${current ? 'bg-brand-subtle text-brand' : 'text-primary hover:bg-surface-muted'}`}
                    >
                      <Icon aria-hidden="true" className="size-4 shrink-0" />
                      {collapsed ? <span className="sr-only">{item.label}</span> : item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </nav>
  );
}
