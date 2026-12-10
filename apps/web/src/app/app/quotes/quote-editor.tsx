'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import type { CatalogItem, Customer, Quote, QuoteLineInput } from '@fsm/contracts';
import { computeTotals, currencyMinorDigits, formatTotals, fromMinor } from '@fsm/domain';
import { CustomerPicker, type PickedCustomer } from '@/components/customer-picker';
import { useFeedback } from '@/components/feedback';
import { Field, FormAlert, PrimaryButton, Select, TextInput } from '@/components/form';
import { formatMoney, secondaryButton } from '@/components/ui';
import { fieldErrors, getJson, sendJson } from '@/lib/client-api';
import { ITEM_TYPE_LABELS } from './status';

type ItemType = QuoteLineInput['itemType'];

interface DraftLine {
  key: string;
  catalogItemId: string | null;
  itemType: ItemType;
  name: string;
  description: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  taxable: boolean;
}

export interface QuoteRequestContext {
  id: string;
  number: string;
  title: string;
  customer: PickedCustomer;
  serviceLocationId: string | null;
}

let counter = 0;
const nextKey = () => `line-${++counter}`;

const inputClass =
  'h-9 w-full rounded-md border border-border-strong bg-surface px-2 text-body aria-[invalid=true]:border-danger';

/** QUO-001/002: create or edit a draft. Totals preview with the server's own function. */
export function QuoteEditor({
  organizationId,
  locale,
  currency,
  defaultTaxRate,
  catalog,
  quote,
  initialCustomer,
  request,
}: {
  organizationId: string;
  locale: string;
  currency: string;
  defaultTaxRate: string;
  catalog: CatalogItem[];
  quote?: Quote;
  initialCustomer?: PickedCustomer | null;
  request?: QuoteRequestContext | null;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [customer, setCustomer] = useState<PickedCustomer | null>(
    quote?.customer ?? request?.customer ?? initialCustomer ?? null,
  );
  const [loaded, setLoaded] = useState<{ customerId: string; locations: Customer['locations'] }>();
  const locations = loaded && loaded.customerId === customer?.id ? loaded.locations : [];
  const [lines, setLines] = useState<DraftLine[]>(() =>
    (quote?.lines ?? []).map((l) => ({
      key: nextKey(),
      catalogItemId: l.catalogItemId,
      itemType: l.itemType,
      name: l.name,
      description: l.description,
      unit: l.unit,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      taxable: l.taxTreatment === 'taxable',
    })),
  );
  const [taxRate, setTaxRate] = useState(quote?.taxRate ?? defaultTaxRate);
  const [pick, setPick] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const e = (k: string) => errors[k];
  const fixedCustomer = Boolean(quote || request);

  useEffect(() => {
    if (!customer) return;
    let cancelled = false;
    void getJson<Customer>(`/api/v1/customers/${customer.id}`, organizationId).then((r) => {
      if (!cancelled && r.ok) {
        setLoaded({
          customerId: customer.id,
          locations: r.data.locations.filter(
            (l) => l.status === 'active' || l.id === quote?.serviceLocation.id,
          ),
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [customer, organizationId, quote?.serviceLocation.id]);

  const payloadLines = (): QuoteLineInput[] =>
    lines.map((l) => ({
      catalogItemId: l.catalogItemId,
      itemType: l.itemType,
      name: l.name.trim(),
      description: l.description.trim(),
      unit: l.unit || 'each',
      quantity: l.quantity.trim(),
      unitPrice: l.unitPrice.trim(),
      taxTreatment: l.taxable ? 'taxable' : 'exempt',
    }));

  const digits = currencyMinorDigits(currency);
  const preview = useMemo(() => {
    const result = computeTotals(
      lines.map((l) => ({
        itemType: l.itemType,
        quantity: l.quantity.trim(),
        unitPrice: l.unitPrice.trim(),
        taxTreatment: l.taxable ? 'taxable' : 'exempt',
      })),
      taxRate.trim(),
      digits,
    );
    return result;
  }, [lines, taxRate, digits]);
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
      },
    ]);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!customer) {
      setErrors({ customerId: 'Choose a customer' });
      setAlert('Some fields need attention.');
      return;
    }
    const data = new FormData(event.currentTarget);
    const text = (k: string) => String(data.get(k) ?? '').trim();
    const expiryDate = text('expiryDate');
    const body: Record<string, unknown> = {
      serviceLocationId: text('serviceLocationId'),
      title: text('title'),
      message: text('message'),
      terms: text('terms'),
      internalNotes: text('internalNotes'),
      taxRate: taxRate.trim(),
      ...(expiryDate ? { expiryDate } : {}),
      lines: payloadLines(),
      ...(quote
        ? { version: quote.version }
        : { customerId: customer.id, requestId: request?.id ?? null }),
    };
    setPending(true);
    setErrors({});
    setAlert(null);
    const result = await sendJson<Quote>(
      quote ? `/api/v1/quotes/${quote.id}` : '/api/v1/quotes',
      body,
      { method: quote ? 'PATCH' : 'POST', organizationId },
    );
    setPending(false);
    if (result.ok) {
      toast(quote ? 'Quote saved.' : `Created ${result.data.number}.`);
      router.push(`/app/quotes/${result.data.id}`);
      router.refresh();
      return;
    }
    if (result.status === 422) {
      setErrors(fieldErrors(result.problem));
      setAlert(
        result.problem.errors?.find((x) => x.path === 'body.lines')?.message ??
          'Some fields need attention.',
      );
    } else {
      setAlert(result.problem.detail ?? 'The quote was not saved. Try again.');
    }
  }

  const services = catalog.filter((c) => c.status === 'active');

  return (
    <form onSubmit={onSubmit} className="grid gap-6">
      {alert ? <FormAlert>{alert}</FormAlert> : null}
      <section aria-labelledby="quote-for" className="grid max-w-2xl gap-5">
        <h2 id="quote-for" className="sr-only">
          Customer and details
        </h2>
        {request ? (
          <p className="text-body">
            <span className="text-secondary">From request </span>
            <Link href={`/app/requests/${request.id}`} className="font-medium text-brand underline">
              {request.number} · {request.title}
            </Link>
          </p>
        ) : null}
        {fixedCustomer ? (
          <p className="text-body">
            <span className="text-secondary">Customer: </span>
            <Link
              href={`/app/customers/${customer!.id}`}
              className="font-medium text-brand underline"
            >
              {customer!.name}
            </Link>
          </p>
        ) : (
          <Field id="customerId" label="Customer" error={e('customerId')}>
            <CustomerPicker
              id="customerId"
              organizationId={organizationId}
              value={customer}
              onChange={setCustomer}
              error={e('customerId')}
            />
          </Field>
        )}
        <Field id="serviceLocationId" label="Service location" error={e('serviceLocationId')}>
          <Select
            id="serviceLocationId"
            required
            defaultValue={quote?.serviceLocation.id ?? request?.serviceLocationId ?? ''}
            key={locations.map((l) => l.id).join()}
            disabled={!customer}
            error={e('serviceLocationId')}
          >
            <option value="" disabled>
              {customer ? 'Choose a location' : 'Choose a customer first'}
            </option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>
                {[l.name, l.line1, l.city].filter(Boolean).join(', ')}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="title" label="Title" error={e('title')}>
          <TextInput
            id="title"
            required
            maxLength={200}
            defaultValue={quote?.title ?? request?.title}
            error={e('title')}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id="expiryDate"
            label="Valid until"
            hint={quote ? undefined : 'Leave empty to use your default validity'}
            error={e('expiryDate')}
          >
            <TextInput
              id="expiryDate"
              type="date"
              defaultValue={quote?.expiryDate}
              error={e('expiryDate')}
            />
          </Field>
          <Field id="taxRate" label="Tax rate (%)" error={e('taxRate')}>
            <TextInput
              id="taxRate"
              inputMode="decimal"
              value={taxRate}
              onChange={(ev) => setTaxRate(ev.target.value)}
              error={e('taxRate')}
            />
          </Field>
        </div>
      </section>

      <section aria-labelledby="lines-heading" className="grid gap-3">
        <h2 id="lines-heading" className="text-title-sm font-semibold">
          Line items
        </h2>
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
                      data-testid="quote-line"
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
                          onChange={(ev) =>
                            update(l.key, { itemType: ev.target.value as ItemType })
                          }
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
                      <td
                        className="px-3 py-2 pt-4 text-right tabular-nums"
                        data-testid="line-amount"
                      >
                        {amount === undefined ? '—' : money(fromMinor(amount, digits))}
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
        <Totals preview={preview} digits={digits} money={money} taxRate={taxRate} />
      </section>

      <section aria-labelledby="notes-heading" className="grid max-w-2xl gap-5">
        <h2 id="notes-heading" className="text-title-sm font-semibold">
          Message and terms
        </h2>
        <Field id="message" label="Message to the customer">
          <textarea
            id="message"
            name="message"
            rows={3}
            maxLength={5000}
            defaultValue={quote?.message}
            className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body"
          />
        </Field>
        <Field id="terms" label="Terms">
          <textarea
            id="terms"
            name="terms"
            rows={3}
            maxLength={10000}
            defaultValue={quote?.terms}
            className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body"
          />
        </Field>
        <Field id="internalNotes" label="Internal notes" hint="Never shown to the customer">
          <textarea
            id="internalNotes"
            name="internalNotes"
            rows={3}
            maxLength={10000}
            defaultValue={quote?.internalNotes}
            className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body"
          />
        </Field>
      </section>
      <div className="flex gap-3">
        <PrimaryButton pending={pending}>{quote ? 'Save quote' : 'Create quote'}</PrimaryButton>
        <Link href={quote ? `/app/quotes/${quote.id}` : '/app/quotes'} className={secondaryButton}>
          Cancel
        </Link>
      </div>
    </form>
  );
}

function Totals({
  preview,
  digits,
  money,
  taxRate,
}: {
  preview: ReturnType<typeof computeTotals>;
  digits: number;
  money: (amount: string) => string;
  taxRate: string;
}) {
  if (!preview.ok) {
    const discount = preview.problems.some((p) => p.code === 'discount_exceeds_subtotal');
    return (
      <p role="status" className="ml-auto text-label text-secondary">
        {discount
          ? 'Discounts are larger than the rest of the quote.'
          : 'Totals appear when every quantity, price and the tax rate are valid.'}
      </p>
    );
  }
  const t = formatTotals(preview.totals, digits);
  return (
    <dl
      aria-label="Totals"
      data-testid="quote-totals"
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
      <dt className="border-t border-border pt-1 font-semibold">Total</dt>
      <dd
        className="border-t border-border pt-1 text-right font-semibold"
        data-testid="quote-total"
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
