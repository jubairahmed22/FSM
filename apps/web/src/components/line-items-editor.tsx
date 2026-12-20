'use client';

import { useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import type { CatalogItem, DocumentLine, QuoteLineInput } from '@fsm/contracts';
import { computeTotals, currencyMinorDigits, formatTotals, fromMinor } from '@fsm/domain';
import { ITEM_TYPE_LABELS } from '@/app/app/services/labels';
import { formatMoney, secondaryButton } from '@/components/ui';

type ItemType = QuoteLineInput['itemType'];

export interface DraftLine {
  key: string;
  catalogItemId: string | null;
  itemType: ItemType;
  name: string;
  description: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  taxable: boolean;
  /** Quotes only (QUO-006): an add-on the customer may choose. */
  optional: boolean;
}

let counter = 0;
const nextKey = () => `line-${++counter}`;

const inputClass =
  'h-9 w-full rounded-md border border-border-strong bg-surface px-2 text-body aria-[invalid=true]:border-danger';

export function toDraftLines(
  lines: readonly (DocumentLine & { optional?: boolean })[] = [],
): DraftLine[] {
  return lines.map((l) => ({
    key: nextKey(),
    catalogItemId: l.catalogItemId,
    itemType: l.itemType,
    name: l.name,
    description: l.description,
    unit: l.unit,
    quantity: l.quantity,
    unitPrice: l.unitPrice,
    taxable: l.taxTreatment === 'taxable',
    optional: l.optional ?? false,
  }));
}

/** Job and invoice lines are never optional; quotes pass `withOptional`. */
export function toLineInputs(lines: readonly DraftLine[], withOptional = false): QuoteLineInput[] {
  return lines.map((l) => ({
    ...(withOptional ? { optional: l.optional } : {}),
    catalogItemId: l.catalogItemId,
    itemType: l.itemType,
    name: l.name.trim(),
    description: l.description.trim(),
    unit: l.unit || 'each',
    quantity: l.quantity.trim(),
    unitPrice: l.unitPrice.trim(),
    taxTreatment: l.taxable ? 'taxable' : 'exempt',
  })) as QuoteLineInput[];
}

/**
 * QUO-002 / JOB-002: priced lines with live totals from the same @fsm/domain function the
 * server uses. Used by the quote and job editors.
 */
export function LineItemsEditor({
  lines,
  setLines,
  catalog,
  currency,
  locale,
  taxRate,
  errors,
  noun,
  testId,
  allowOptional = false,
}: {
  lines: DraftLine[];
  setLines: Dispatch<SetStateAction<DraftLine[]>>;
  catalog: CatalogItem[];
  currency: string;
  locale: string;
  taxRate: string;
  errors: Record<string, string>;
  /** "quote" or "job", used in messages. */
  noun: string;
  /** Prefix of test ids: `${testId}-line`, `${testId}-totals`, `${testId}-total`. */
  testId: string;
  /** Quotes: lines can be marked optional, left out of the totals (QUO-006). */
  allowOptional?: boolean;
}) {
  const [pick, setPick] = useState('');
  const e = (k: string) => errors[k];
  const digits = currencyMinorDigits(currency);
  const preview = useMemo(
    () =>
      computeTotals(
        lines.map((l) => ({
          itemType: l.itemType,
          quantity: l.quantity.trim(),
          unitPrice: l.unitPrice.trim(),
          taxTreatment: l.taxable ? 'taxable' : 'exempt',
          optional: allowOptional && l.optional,
        })),
        taxRate.trim(),
        digits,
      ),
    [lines, taxRate, digits, allowOptional],
  );
  const money = (amount: string) => formatMoney(amount, currency, locale);

  function update(key: string, changes: Partial<DraftLine>) {
    setLines((all) => all.map((l) => (l.key === key ? { ...l, ...changes } : l)));
  }
  function move(index: number, by: -1 | 1) {
    setLines((all) => {
      const next = [...all];
      const [line] = next.splice(index, 1);
      next.splice(index + by, 0, line!);
      return next;
    });
  }
  function addCatalogItem() {
    const item = catalog.find((c) => c.id === pick);
    if (!item) return;
    setLines((all) => [
      ...all,
      {
        key: nextKey(),
        catalogItemId: item.id,
        itemType: item.itemType,
        name: item.name,
        description: item.description,
        unit: item.unit,
        quantity: '1',
        unitPrice: item.unitPrice,
        taxable: item.taxTreatment === 'taxable',
        optional: false,
      },
    ]);
    setPick('');
  }
  function addCustomLine() {
    setLines((all) => [
      ...all,
      {
        key: nextKey(),
        catalogItemId: null,
        itemType: 'service',
        name: '',
        description: '',
        unit: 'each',
        quantity: '1',
        unitPrice: '0',
        taxable: true,
        optional: false,
      },
    ]);
  }

  const services = catalog.filter((c) => c.status === 'active');

  return (
    <>
      {lines.length === 0 ? (
        <p className="text-body text-secondary">No lines yet. Add a service or a custom line.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full min-w-[48rem] text-left text-body">
            <caption className="sr-only">Line items</caption>
            <thead className="text-label text-secondary">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Item
                </th>
                <th scope="col" className="w-32 px-3 py-2 font-medium">
                  Type
                </th>
                <th scope="col" className="w-24 px-3 py-2 font-medium">
                  Qty
                </th>
                <th scope="col" className="w-32 px-3 py-2 font-medium">
                  Unit price
                </th>
                <th scope="col" className="w-20 px-3 py-2 font-medium">
                  Taxable
                </th>
                {allowOptional ? (
                  <th scope="col" className="w-20 px-3 py-2 font-medium">
                    Optional
                  </th>
                ) : null}
                <th scope="col" className="w-28 px-3 py-2 text-right font-medium">
                  Amount
                </th>
                <th scope="col" className="w-28 px-3 py-2">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => {
                const n = i + 1;
                const err = (f: string) => e(`lines.${i}.${f}`);
                const amount = preview.ok ? preview.totals.lines[i] : undefined;
                return (
                  <tr
                    key={l.key}
                    data-testid={`${testId}-line`}
                    className="border-t border-border align-top"
                  >
                    <td className="px-3 py-2">
                      <input
                        aria-label={`Line ${n} name`}
                        value={l.name}
                        maxLength={200}
                        required
                        onChange={(ev) => update(l.key, { name: ev.target.value })}
                        aria-invalid={err('name') ? true : undefined}
                        className={inputClass}
                      />
                      <textarea
                        aria-label={`Line ${n} description`}
                        value={l.description}
                        maxLength={2000}
                        rows={1}
                        placeholder="Description (optional)"
                        onChange={(ev) => update(l.key, { description: ev.target.value })}
                        className="mt-1 w-full rounded-md border border-border bg-surface px-2 py-1 text-label"
                      />
                      {err('name') ? (
                        <p className="text-caption font-medium text-danger">{err('name')}</p>
                      ) : null}
                    </td>
                    <td className="px-3 py-2">
                      <select
                        aria-label={`Line ${n} type`}
                        value={l.itemType}
                        onChange={(ev) => {
                          const itemType = ev.target.value as ItemType;
                          // A discount cannot be optional (QUO-006).
                          update(l.key, {
                            itemType,
                            ...(itemType === 'discount' ? { optional: false } : {}),
                          });
                        }}
                        className={inputClass}
                      >
                        {Object.entries(ITEM_TYPE_LABELS).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-3 py-2">
                      <input
                        aria-label={`Line ${n} quantity`}
                        inputMode="decimal"
                        value={l.quantity}
                        onChange={(ev) => update(l.key, { quantity: ev.target.value })}
                        aria-invalid={err('quantity') ? true : undefined}
                        className={`${inputClass} tabular-nums`}
                      />
                      {err('quantity') ? (
                        <p className="text-caption font-medium text-danger">{err('quantity')}</p>
                      ) : null}
                    </td>
                    <td className="px-3 py-2">
                      <input
                        aria-label={`Line ${n} unit price`}
                        inputMode="decimal"
                        value={l.unitPrice}
                        onChange={(ev) => update(l.key, { unitPrice: ev.target.value })}
                        aria-invalid={err('unitPrice') ? true : undefined}
                        className={`${inputClass} tabular-nums`}
                      />
                      {err('unitPrice') ? (
                        <p className="text-caption font-medium text-danger">{err('unitPrice')}</p>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <input
                        type="checkbox"
                        aria-label={`Line ${n} taxable`}
                        checked={l.taxable}
                        onChange={(ev) => update(l.key, { taxable: ev.target.checked })}
                        className="mt-2 size-4"
                      />
                    </td>
                    {allowOptional ? (
                      <td className="px-3 py-2 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Line ${n} optional`}
                          checked={l.optional}
                          disabled={l.itemType === 'discount'}
                          onChange={(ev) => update(l.key, { optional: ev.target.checked })}
                          className="mt-2 size-4"
                        />
                        {err('optional') ? (
                          <p className="text-caption font-medium text-danger">{err('optional')}</p>
                        ) : null}
                      </td>
                    ) : null}
                    <td
                      className="px-3 py-2 pt-4 text-right tabular-nums"
                      data-testid="line-amount"
                    >
                      {amount === undefined
                        ? '—'
                        : `${allowOptional && l.optional ? '+' : ''}${money(fromMinor(amount, digits))}`}
                      {allowOptional && l.optional ? (
                        <span className="block text-caption text-secondary">Not in total</span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex justify-end gap-1">
                        <IconButton
                          label={`Move line ${n} up`}
                          disabled={i === 0}
                          onClick={() => move(i, -1)}
                        >
                          <ArrowUp className="size-4" />
                        </IconButton>
                        <IconButton
                          label={`Move line ${n} down`}
                          disabled={i === lines.length - 1}
                          onClick={() => move(i, 1)}
                        >
                          <ArrowDown className="size-4" />
                        </IconButton>
                        <IconButton
                          label={`Remove line ${n}`}
                          onClick={() => setLines((all) => all.filter((x) => x.key !== l.key))}
                        >
                          <Trash2 className="size-4 text-danger" />
                        </IconButton>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex flex-wrap items-end gap-3">
        {services.length > 0 ? (
          <>
            <label className="flex min-w-64 flex-col gap-1 text-label font-medium">
              Add from services
              <select
                value={pick}
                onChange={(ev) => setPick(ev.target.value)}
                className="h-10 rounded-md border border-border-strong bg-surface px-2 text-body font-normal"
              >
                <option value="">Choose a service or item…</option>
                {services.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} · {formatMoney(c.unitPrice, currency, locale, { unitPrice: true })}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={addCatalogItem}
              disabled={!pick}
              className={secondaryButton}
            >
              <Plus aria-hidden="true" className="size-4" />
              Add item
            </button>
          </>
        ) : null}
        <button type="button" onClick={addCustomLine} className={secondaryButton}>
          <Plus aria-hidden="true" className="size-4" />
          Add custom line
        </button>
      </div>
      <Totals
        hasOptions={allowOptional && lines.some((l) => l.optional)}
        preview={preview}
        digits={digits}
        money={money}
        taxRate={taxRate}
        noun={noun}
        testId={testId}
      />
    </>
  );
}

function Totals({
  hasOptions,
  preview,
  digits,
  money,
  taxRate,
  noun,
  testId,
}: {
  hasOptions: boolean;
  preview: ReturnType<typeof computeTotals>;
  digits: number;
  money: (amount: string) => string;
  taxRate: string;
  noun: string;
  testId: string;
}) {
  if (!preview.ok) {
    const discount = preview.problems.some((p) => p.code === 'discount_exceeds_subtotal');
    return (
      <p role="status" className="ml-auto text-label text-secondary">
        {discount
          ? `Discounts are larger than the rest of the ${noun}.`
          : 'Totals appear when every quantity, price and the tax rate are valid.'}
      </p>
    );
  }
  const t = formatTotals(preview.totals, digits);
  return (
    <dl
      aria-label="Totals"
      data-testid={`${testId}-totals`}
      className="ml-auto grid w-full max-w-xs grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-body tabular-nums"
    >
      <dt className="text-secondary">Subtotal</dt>
      <dd className="text-right">{money(t.subtotal)}</dd>
      {preview.totals.discountMinor > 0n ? (
        <>
          <dt className="text-secondary">Discounts</dt>
          <dd className="text-right">−{money(t.discount)}</dd>
        </>
      ) : null}
      <dt className="text-secondary">Tax ({taxRate || 0}%)</dt>
      <dd className="text-right">{money(t.tax)}</dd>
      <dt className="border-t border-border pt-1 font-semibold">
        {hasOptions ? 'Total without options' : 'Total'}
      </dt>
      <dd
        className="border-t border-border pt-1 text-right font-semibold"
        data-testid={`${testId}-total`}
      >
        {money(t.total)}
      </dd>
    </dl>
  );
}

function IconButton({
  label,
  children,
  ...props
}: { label: string; children: React.ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="inline-flex size-8 items-center justify-center rounded-md border border-border hover:bg-surface-muted disabled:opacity-40"
      {...props}
    >
      {children}
    </button>
  );
}
