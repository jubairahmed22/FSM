'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { ServiceCategory } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { Field, TextInput } from '@/components/form';
import { secondaryButton } from '@/components/ui';
import { fieldErrors, sendJson } from '@/lib/client-api';

/** CAT-001 categories: add, archive and restore. Archived ones stay on existing items. */
export function CategoryManager({
  organizationId,
  categories,
  canManage,
}: {
  organizationId: string;
  categories: ServiceCategory[];
  canManage: boolean;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = String(new FormData(form).get('categoryName') ?? '');
    setBusy(true);
    const result = await sendJson('/api/v1/catalog/categories', { name }, { organizationId });
    setBusy(false);
    if (!result.ok) {
      setError(fieldErrors(result.problem).name ?? result.problem.detail ?? 'Not saved.');
      return;
    }
    setError(undefined);
    form.reset();
    toast(`Added ${name}.`);
    router.refresh();
  }

  async function setStatus(category: ServiceCategory, status: 'active' | 'archived') {
    const result = await sendJson(
      `/api/v1/catalog/categories/${category.id}`,
      { status, version: category.version },
      { method: 'PATCH', organizationId },
    );
    if (result.ok) {
      toast(status === 'archived' ? `Archived ${category.name}.` : `Restored ${category.name}.`);
      router.refresh();
    } else {
      toast(result.problem.detail ?? 'The category was not changed.', 'error');
    }
  }

  return (
    <section
      aria-labelledby="categories-heading"
      className="grid content-start gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <h2 id="categories-heading" className="text-title-sm font-semibold">
        Categories
      </h2>
      {categories.length === 0 ? (
        <p className="text-label text-secondary">No categories yet.</p>
      ) : (
        <ul className="grid gap-1">
          {categories.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-2 text-label">
              <Link
                href={`/app/services?categoryId=${c.id}&status=all`}
                className={
                  c.status === 'archived' ? 'text-secondary line-through' : 'hover:underline'
                }
              >
                {c.name} <span className="text-secondary">({c.itemCount})</span>
              </Link>
              {canManage ? (
                <button
                  type="button"
                  onClick={() => void setStatus(c, c.status === 'active' ? 'archived' : 'active')}
                  className="rounded px-2 py-1 text-caption font-medium text-brand hover:bg-surface-muted"
                >
                  {c.status === 'active' ? 'Archive' : 'Restore'}
                  <span className="sr-only"> {c.name}</span>
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {canManage ? (
        <form onSubmit={add} className="grid gap-2 border-t border-border pt-3">
          <Field id="categoryName" label="New category" error={error}>
            <TextInput id="categoryName" required maxLength={120} error={error} />
          </Field>
          <button type="submit" disabled={busy} className={secondaryButton}>
            Add category
          </button>
        </form>
      ) : null}
    </section>
  );
}
