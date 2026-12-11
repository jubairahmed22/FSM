'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { BookOpen, Plus } from 'lucide-react';
import type { CatalogItem, PriceBook } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { formatMoney, primaryButton, secondaryButton } from '@/components/ui';
import { fieldErrors, sendJson } from '@/lib/client-api';

const inputClass = 'h-10 rounded-md border border-border-strong bg-surface px-3 text-body';

export function PriceBookManager({
  organizationId,
  currency,
  locale,
  books,
  items,
  branches,
  canManage,
}: {
  organizationId: string;
  currency: string;
  locale: string;
  books: PriceBook[];
  items: CatalogItem[];
  branches: { id: string; name: string }[];
  canManage: boolean;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [editing, setEditing] = useState<PriceBook | 'new' | null>(null);
  const money = (v: string) => formatMoney(v, currency, locale, { unitPrice: true });

  async function setStatus(book: PriceBook, status: 'active' | 'archived') {
    const r = await sendJson(
      `/api/v1/catalog/price-books/${book.id}`,
      { status, version: book.version },
      { method: 'PATCH', organizationId },
    );
    if (r.ok) {
      toast(status === 'archived' ? 'Price book archived.' : 'Price book restored.');
      router.refresh();
    } else toast(r.problem.detail ?? 'Not saved.', 'error');
  }

  return (
    <section className="grid gap-4">
      {canManage ? (
        <div>
          <button type="button" onClick={() => setEditing('new')} className={primaryButton}>
            <Plus aria-hidden="true" className="size-4" />
            New price book
          </button>
        </div>
      ) : null}
      {books.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border-strong px-4 py-6 text-center text-body text-secondary">
          No price books yet. Every customer pays the catalog price.
        </p>
      ) : (
        <ul className="grid gap-3">
          {books.map((b) => (
            <li
              key={b.id}
              data-testid="price-book"
              aria-label={b.name}
              className="grid gap-2 rounded-lg border border-border bg-surface p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="grid gap-0.5">
                  <span className="inline-flex items-center gap-2 font-medium">
                    <BookOpen aria-hidden="true" className="size-4" />
                    {b.name}
                    {b.status === 'archived' ? (
                      <span className="rounded-full bg-surface-muted px-2 text-caption">
                        Archived
                      </span>
                    ) : null}
                  </span>
                  <span className="text-label text-secondary">{scopeOf(b)}</span>
                </div>
                {canManage ? (
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setEditing(b)} className={secondaryButton}>
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void setStatus(b, b.status === 'active' ? 'archived' : 'active')
                      }
                      className={secondaryButton}
                    >
                      {b.status === 'active' ? 'Archive' : 'Restore'}
                    </button>
                  </div>
                ) : null}
              </div>
              {b.entries.length === 0 ? (
                <p className="text-label text-secondary">No prices yet.</p>
              ) : (
                <ul className="flex flex-wrap gap-2 text-label">
                  {b.entries.map((e) => (
                    <li
                      key={e.catalogItemId}
                      className="rounded-full border border-border bg-surface-muted px-3 py-0.5"
                    >
                      {e.itemName}: {money(e.unitPrice)}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing ? (
        <PriceBookDialog
          organizationId={organizationId}
          book={editing === 'new' ? null : editing}
          items={items.filter(
            (i) =>
              i.status === 'active' ||
              (editing !== 'new' && editing.entries.some((e) => e.catalogItemId === i.id)),
          )}
          money={money}
          branches={branches}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            toast('Price book saved.');
            router.refresh();
          }}
        />
      ) : null}
    </section>
  );
}

function scopeOf(b: PriceBook) {
  const who = b.customerTag ? `Customers tagged “${b.customerTag}”` : 'All customers';
  const branch = b.branch ? ` at ${b.branch.name}` : '';
  const when =
    b.effectiveFrom && b.effectiveTo
      ? `from ${b.effectiveFrom} to ${b.effectiveTo}`
      : b.effectiveFrom
        ? `from ${b.effectiveFrom}`
        : b.effectiveTo
          ? `until ${b.effectiveTo}`
          : 'at any date';
  return `${who}${branch}, ${when}`;
}

function PriceBookDialog({
  organizationId,
  book,
  items,
  money,
  branches,
  onClose,
  onSaved,
}: {
  organizationId: string;
  book: PriceBook | null;
  items: CatalogItem[];
  money: (v: string) => string;
  branches: { id: string; name: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    ref.current?.showModal();
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const text = (k: string) => String(data.get(k) ?? '').trim();
    const entries = items.flatMap((i) => {
      const price = text(`price-${i.id}`);
      return price ? [{ catalogItemId: i.id, unitPrice: price }] : [];
    });
    const body = {
      name: text('name'),
      customerTag: text('customerTag') || null,
      // ORG-005: the branch picker shows once there is more than one branch.
      ...(branches.length > 1 ? { branchId: text('branchId') || null } : {}),
      effectiveFrom: text('effectiveFrom') || null,
      effectiveTo: text('effectiveTo') || null,
      entries,
      ...(book ? { version: book.version } : {}),
    };
    setPending(true);
    const r = await sendJson(
      book ? `/api/v1/catalog/price-books/${book.id}` : '/api/v1/catalog/price-books',
      body,
      { method: book ? 'PATCH' : 'POST', organizationId },
    );
    setPending(false);
    if (r.ok) return onSaved();
    setErrors(fieldErrors(r.problem));
    setAlert(r.problem.detail ?? r.problem.errors?.[0]?.message ?? 'Not saved.');
  }

  const price = (id: string) => book?.entries.find((e) => e.catalogItemId === id)?.unitPrice;
  return (
    <dialog
      ref={ref}
      aria-labelledby="price-book-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="m-auto w-full max-w-2xl rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40"
    >
      <form onSubmit={submit} className="grid gap-4">
        <h2 id="price-book-title" className="text-title-sm font-semibold">
          {book ? `Edit ${book.name}` : 'New price book'}
        </h2>
        {alert ? (
          <p role="alert" className="text-label font-medium text-danger">
            {alert}
          </p>
        ) : null}
        <label className="grid gap-1 text-label font-medium">
          Name
          <input
            name="name"
            required
            maxLength={120}
            defaultValue={book?.name}
            aria-invalid={errors.name ? true : undefined}
            className={inputClass}
          />
        </label>
        <label className="grid gap-1 text-label font-medium">
          Customer tag
          <input
            name="customerTag"
            maxLength={50}
            defaultValue={book?.customerTag ?? ''}
            placeholder="Leave empty for all customers"
            className={inputClass}
          />
        </label>
        {branches.length > 1 ? (
          <label className="grid gap-1 text-label font-medium">
            Branch
            <select name="branchId" defaultValue={book?.branch?.id ?? ''} className={inputClass}>
              <option value="">All branches</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-label font-medium">
            Effective from
            <input
              type="date"
              name="effectiveFrom"
              defaultValue={book?.effectiveFrom ?? ''}
              className={inputClass}
            />
          </label>
          <label className="grid gap-1 text-label font-medium">
            Effective until
            <input
              type="date"
              name="effectiveTo"
              defaultValue={book?.effectiveTo ?? ''}
              aria-invalid={errors.effectiveTo ? true : undefined}
              className={inputClass}
            />
            {errors.effectiveTo ? (
              <span className="text-caption text-danger">{errors.effectiveTo}</span>
            ) : null}
          </label>
        </div>
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-label font-medium">Prices</legend>
          <p className="text-caption text-secondary">
            Leave a price empty to use the catalog price (or another matching book).
          </p>
          <div className="grid max-h-[40vh] gap-2 overflow-y-auto">
            {items.map((i) => (
              <label key={i.id} className="grid grid-cols-[1fr_9rem] items-center gap-3 text-body">
                <span>
                  {i.name}{' '}
                  <span className="text-caption text-secondary">catalog {money(i.unitPrice)}</span>
                </span>
                <input
                  name={`price-${i.id}`}
                  inputMode="decimal"
                  aria-label={`${i.name} price`}
                  defaultValue={price(i.id) ?? ''}
                  className={inputClass}
                />
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={secondaryButton}>
            Cancel
          </button>
          <button type="submit" disabled={pending} className={primaryButton}>
            Save price book
          </button>
        </div>
      </form>
    </dialog>
  );
}
