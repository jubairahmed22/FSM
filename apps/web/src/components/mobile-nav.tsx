'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LogOut, Menu, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { OFFICE_NAV, unavailableReason } from '@/lib/navigation';

/**
 * Navigation on a phone (PRD 4.3): the sidebar is hidden below `md`, so a menu button opens the
 * same groups in a modal drawer. A native `<dialog>` gives focus trapping and Escape for free; it
 * closes on navigation so the new page is not hidden behind it.
 */
export function MobileNav({
  userName,
  roleName,
  onSignOut,
}: {
  userName: string;
  roleName: string;
  onSignOut: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const pathname = usePathname();

  useEffect(() => {
    ref.current?.close();
  }, [pathname]);

  return (
    <>
      <button
        type="button"
        onClick={() => ref.current?.showModal()}
        aria-haspopup="dialog"
        className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-border text-primary hover:bg-surface-muted md:hidden"
      >
        <Menu aria-hidden="true" className="size-5" />
        <span className="sr-only">Menu</span>
      </button>
      <dialog
        ref={ref}
        aria-label="Menu"
        // Clicking the backdrop (the dialog element itself, outside the panel) closes it.
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
        className="m-0 h-dvh max-h-none w-72 max-w-[85vw] bg-surface p-0 text-primary shadow-xl backdrop:bg-black/40 md:hidden"
      >
        <div className="flex h-full flex-col">
          <div className="flex h-14 items-center justify-between border-b border-border px-4">
            <span className="text-title-sm font-semibold text-brand">FSM</span>
            <button
              type="button"
              onClick={() => ref.current?.close()}
              className="inline-flex size-9 items-center justify-center rounded-md text-secondary hover:bg-surface-muted"
            >
              <X aria-hidden="true" className="size-5" />
              <span className="sr-only">Close menu</span>
            </button>
          </div>
          <nav aria-label="Main" className="flex-1 overflow-y-auto px-2 py-3">
            {OFFICE_NAV.map((group) => (
              <div key={group.label} className="mb-3">
                <p className="px-2 pb-1 text-caption font-medium uppercase tracking-wide text-secondary">
                  {group.label}
                </p>
                <ul>
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const section = item.href.split('/').slice(0, 3).join('/');
                    const current = pathname === section || pathname.startsWith(`${section}/`);
                    const base =
                      'flex h-11 items-center gap-3 rounded-md px-2 text-body font-medium';
                    if (!item.available) {
                      return (
                        <li key={item.href}>
                          <span
                            aria-disabled="true"
                            className={`${base} text-secondary opacity-60`}
                          >
                            <Icon aria-hidden="true" className="size-4 shrink-0" />
                            <span className="flex-1">{item.label}</span>
                            <span className="sr-only">{` — ${unavailableReason(item)}`}</span>
                          </span>
                        </li>
                      );
                    }
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          aria-current={current ? 'page' : undefined}
                          className={`${base} ${current ? 'bg-brand-subtle text-brand' : 'hover:bg-surface-muted'}`}
                        >
                          <Icon aria-hidden="true" className="size-4 shrink-0" />
                          {item.label}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>
          <div className="flex items-center gap-3 border-t border-border p-4">
            <p className="min-w-0 flex-1 text-label leading-tight">
              <span className="block truncate font-medium">{userName}</span>
              <span className="block text-caption text-secondary">{roleName}</span>
            </p>
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex h-9 items-center gap-2 rounded-md border border-border px-3 text-label font-medium hover:bg-surface-muted"
            >
              <LogOut aria-hidden="true" className="size-4" />
              Sign out
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
