'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';

const TABS = [
  { href: '/app/insights/visits', label: 'Visits' },
  { href: '/app/insights/jobs', label: 'Jobs' },
  { href: '/app/insights/quotes', label: 'Quotes' },
  { href: '/app/insights/invoices', label: 'Invoices' },
  { href: '/app/insights/requests', label: 'Requests' },
  { href: '/app/insights/documentation', label: 'Documentation' },
];

/** Report tabs; the chosen dates carry over from one report to the next. */
export function InsightsNav() {
  const pathname = usePathname();
  const search = useSearchParams();
  const dates = new URLSearchParams();
  for (const key of ['from', 'to']) {
    const value = search.get(key);
    if (value) dates.set(key, value);
  }
  const suffix = dates.size > 0 ? `?${dates}` : '';
  return (
    <nav aria-label="Reports" className="flex gap-1 overflow-x-auto border-b border-border">
      {TABS.map((tab) => {
        const current = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
        return (
          <Link
            key={tab.href}
            href={`${tab.href}${suffix}`}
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
