'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import type { CatalogItem, Customer, DepositRule, Quote, ResolvedPrices } from '@fsm/contracts';
import { CustomerPicker, type PickedCustomer } from '@/components/customer-picker';
import { useFeedback } from '@/components/feedback';
import { Field, FormAlert, PrimaryButton, Select, TextInput } from '@/components/form';
import {
  LineItemsEditor,
  toDraftLines,
  toLineInputs,
  type DraftLine,
} from '@/components/line-items-editor';
import { secondaryButton } from '@/components/ui';
import { fieldErrors, getJson, sendJson } from '@/lib/client-api';

export interface QuoteRequestContext {
  id: string;
  number: string;
  title: string;
  customer: PickedCustomer;
  serviceLocationId: string | null;
}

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
  // CAT-005: catalog prices for this customer today, from the applicable price books.
  const [priced, setPriced] = useState<ResolvedPrices>();
  const prices = priced && priced.customerId === customer?.id ? priced.prices : [];
  const pricedCatalog = catalog.map((item) => {
    const p = prices.find((x) => x.catalogItemId === item.id);
    return p ? { ...item, unitPrice: p.unitPrice } : item;
  });
  const bookNames = [
    ...new Set(prices.flatMap((p) => (p.priceBook ? [p.priceBook.name] : []))),
  ].sort();
  const [lines, setLines] = useState<DraftLine[]>(() => toDraftLines(quote?.lines));
  const [taxRate, setTaxRate] = useState(quote?.taxRate ?? defaultTaxRate);
  const [depositType, setDepositType] = useState<DepositRule['type']>(
    quote?.deposit.type ?? 'none',
  );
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
    if (catalog.length > 0) {
      void getJson<ResolvedPrices>(
        `/api/v1/catalog/prices?customerId=${customer.id}`,
        organizationId,
      ).then((r) => {
        if (!cancelled && r.ok) setPriced(r.data);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [customer, organizationId, quote?.serviceLocation.id, catalog.length]);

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
      lines: toLineInputs(lines, true),
      deposit:
        depositType === 'percent'
          ? { type: 'percent', percent: text('depositPercent') }
          : depositType === 'fixed'
            ? { type: 'fixed', amount: text('depositAmount') }
            : { type: 'none' },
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
        {bookNames.length > 0 ? (
          <p data-testid="price-books-note" className="text-label text-secondary">
            Catalog prices for this customer come from{' '}
            {bookNames.length === 1 ? 'the price book' : 'the price books'} {bookNames.join(', ')}.
          </p>
        ) : null}
        <LineItemsEditor
          allowOptional
          lines={lines}
          setLines={setLines}
          catalog={pricedCatalog}
          currency={currency}
          locale={locale}
          taxRate={taxRate}
          errors={errors}
          noun="quote"
          testId="quote"
        />
      </section>

      <section aria-labelledby="deposit-heading" className="grid max-w-2xl gap-4">
        <h2 id="deposit-heading" className="text-title-sm font-semibold">
          Deposit
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id="depositType"
            label="Deposit on approval"
            hint="Worked out on the total the customer approves, including chosen options"
          >
            <Select
              id="depositType"
              value={depositType}
              onChange={(ev) => setDepositType(ev.target.value as DepositRule['type'])}
            >
              <option value="none">No deposit</option>
              <option value="percent">Percentage of the total</option>
              <option value="fixed">Fixed amount</option>
            </Select>
          </Field>
          {depositType === 'percent' ? (
            <Field id="depositPercent" label="Deposit (%)" error={e('deposit.percent')}>
              <TextInput
                id="depositPercent"
                inputMode="decimal"
                defaultValue={quote?.deposit.type === 'percent' ? quote.deposit.percent : ''}
                error={e('deposit.percent')}
              />
            </Field>
          ) : depositType === 'fixed' ? (
            <Field id="depositAmount" label={`Deposit (${currency})`} error={e('deposit.amount')}>
              <TextInput
                id="depositAmount"
                inputMode="decimal"
                defaultValue={quote?.deposit.type === 'fixed' ? quote.deposit.amount : ''}
                error={e('deposit.amount')}
              />
            </Field>
          ) : null}
        </div>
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
