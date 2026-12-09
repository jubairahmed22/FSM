'use client';

import { useId, useRef, useState } from 'react';
import type { CustomerSummary } from '@fsm/contracts';
import { getJson } from '@/lib/client-api';

export interface PickedCustomer {
  id: string;
  name: string;
}

/**
 * Searchable customer field (ARIA combobox with a listbox popup). Arrow keys move, Enter picks,
 * Escape closes. Only active customers are offered.
 */
export function CustomerPicker({
  id,
  organizationId,
  value,
  onChange,
  error,
}: {
  id: string;
  organizationId: string;
  value: PickedCustomer | null;
  onChange: (customer: PickedCustomer | null) => void;
  error?: string;
}) {
  const listId = useId();
  const [text, setText] = useState(value?.name ?? '');
  const [results, setResults] = useState<CustomerSummary[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  function search(q: string) {
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      const params = new URLSearchParams({ limit: '8', sort: 'name' });
      if (q.trim()) params.set('q', q.trim());
      const result = await getJson<{ data: CustomerSummary[] }>(
        `/api/v1/customers?${params}`,
        organizationId,
      );
      if (result.ok) {
        setResults(result.data.data);
        setActive(0);
        setOpen(true);
      }
    }, 200);
  }

  function pick(c: CustomerSummary) {
    onChange({ id: c.id, name: c.displayName });
    setText(c.displayName);
    setOpen(false);
  }

  return (
    <div className="relative">
      <input
        id={id}
        name={id}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && results[active] ? `${listId}-${active}` : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        autoComplete="off"
        placeholder="Search by name, email or phone"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (value) onChange(null);
          search(e.target.value);
        }}
        onFocus={() => {
          if (!value) search(text);
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (!open || results.length === 0) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => (a + 1) % results.length);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => (a - 1 + results.length) % results.length);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            pick(results[active]!);
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
        className="h-10 w-full rounded-md border border-border-strong bg-surface px-3 text-body aria-[invalid=true]:border-danger"
      />
      {open ? (
        <ul
          id={listId}
          role="listbox"
          aria-label="Customers"
          className="absolute z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-md border border-border bg-surface py-1 shadow-[var(--fsm-shadow-overlay)]"
        >
          {results.length === 0 ? (
            <li className="px-3 py-2 text-label text-secondary">No matching customers</li>
          ) : (
            results.map((c, i) => (
              <li
                key={c.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(c);
                }}
                className="cursor-pointer px-3 py-2 text-body aria-selected:bg-surface-muted"
              >
                <span className="font-medium">{c.displayName}</span>
                <span className="block text-caption text-secondary">
                  {[c.email, c.phone, c.primaryCity].filter(Boolean).join(' · ')}
                </span>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}
