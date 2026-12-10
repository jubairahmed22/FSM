'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';

/** Entries appear only when the member holds the permission (PRD 4.3 quick-create). */
const ITEMS = [
  { label: 'Request', href: '/app/requests/new', permission: 'request.create' },
  { label: 'Quote', href: '/app/quotes/new', permission: 'quote.create' },
  { label: 'Job', href: '/app/jobs/new', permission: 'job.create' },
  { label: 'Customer', href: '/app/customers/new', permission: 'customer.create' },
  { label: 'Invite teammate', href: '/app/team#invite', permission: 'users.invite' },
] as const;

export function QuickCreate({ permissions }: { permissions: readonly string[] }) {
  const items = ITEMS.filter((i) => permissions.includes(i.permission));
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    root.current?.querySelector('a')?.focus();
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (items.length === 0) return null;
  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls="quick-create-menu"
        onClick={() => setOpen((o) => !o)}
        className="inline-flex h-9 items-center gap-1.5 rounded-md bg-brand px-3 text-label font-medium text-brand-contrast hover:bg-brand-hover"
      >
        <Plus aria-hidden="true" className="size-4" />
        New
      </button>
      {open ? (
        <ul
          id="quick-create-menu"
          aria-label="Create new"
          className="absolute right-0 z-40 mt-1 min-w-48 rounded-md border border-border bg-surface py-1 shadow-[var(--fsm-shadow-overlay)]"
        >
          {items.map((item) => (
            <li key={item.href}>
              <Link
                href={item.href}
                onClick={() => setOpen(false)}
                className="block px-3 py-2 text-label hover:bg-surface-muted focus:bg-surface-muted"
              >
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
