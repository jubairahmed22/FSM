'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import type { CatalogItem, Customer, Invoice } from '@fsm/contracts';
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

/** FIN-001/002: create or edit a draft invoice. Issued invoices cannot be edited. */
export function InvoiceEditor({
  organizationId,
  locale,
  currency,
  defaultTaxRate,
  catalog,
  invoice,
  initialCustomer,
}: {
  organizationId: string;
  locale: string;
  currency: string;
  defaultTaxRate: string;
  catalog: CatalogItem[];
  invoice?: Invoice;
  initialCustomer?: PickedCustomer | null;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [customer, setCustomer] = useState<PickedCustomer | null>(
    invoice?.customer ?? initialCustomer ?? null,
  );
  const [loaded, setLoaded] = useState<{ customerId: string; locations: Customer['locations'] }>();
  const locations = loaded && loaded.customerId === customer?.id ? loaded.locations : [];
  const [lines, setLines] = useState<DraftLine[]>(() => toDraftLines(invoice?.lines));
  const [taxRate, setTaxRate] = useState(invoice?.taxRate ?? defaultTaxRate);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const e = (k: string) => errors[k];
  const fixedCustomer = Boolean(invoice);

  useEffect(() => {
    if (!customer) return;
    let cancelled = false;
    void getJson<Customer>(`/api/v1/customers/${customer.id}`, organizationId).then((r) => {
      if (!cancelled && r.ok) {
        setLoaded({
          customerId: customer.id,
          locations: r.data.locations.filter(
            (l) => l.status === 'active' || l.id === invoice?.serviceLocation.id,
          ),
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [customer, organizationId, invoice?.serviceLocation.id]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!customer) {
      setErrors({ customerId: 'Choose a customer' });
      setAlert('Some fields need attention.');
      return;
    }
    const data = new FormData(event.currentTarget);
    const text = (k: string) => String(data.get(k) ?? '').trim();
    const dueDate = text('dueDate');
    const body: Record<string, unknown> = {
      serviceLocationId: text('serviceLocationId'),
      title: text('title'),
      message: text('message'),
      terms: text('terms'),
      internalNotes: text('internalNotes'),
      taxRate: taxRate.trim(),
      ...(dueDate ? { dueDate } : {}),
      lines: toLineInputs(lines),
      ...(invoice ? { version: invoice.version } : { customerId: customer.id }),
    };
    setPending(true);
    setErrors({});
    setAlert(null);
    const result = await sendJson<Invoice>(
      invoice ? `/api/v1/invoices/${invoice.id}` : '/api/v1/invoices',
      body,
      { method: invoice ? 'PATCH' : 'POST', organizationId },
    );
    setPending(false);
    if (result.ok) {
      toast(invoice ? 'Invoice saved.' : `Created ${result.data.number}.`);
      router.push(`/app/invoices/${result.data.id}`);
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
      setAlert(result.problem.detail ?? 'The invoice was not saved. Try again.');
    }
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-6">
      {alert ? <FormAlert>{alert}</FormAlert> : null}
      <section aria-labelledby="invoice-for" className="grid max-w-2xl gap-5">
        <h2 id="invoice-for" className="sr-only">
          Customer and details
        </h2>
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
            defaultValue={invoice?.serviceLocation.id ?? ''}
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
            defaultValue={invoice?.title}
            error={e('title')}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id="dueDate"
            label="Due date"
            hint={invoice ? undefined : 'Leave empty to use your payment terms'}
            error={e('dueDate')}
          >
            <TextInput
              id="dueDate"
              type="date"
              defaultValue={invoice?.dueDate}
              error={e('dueDate')}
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
        <LineItemsEditor
          lines={lines}
          setLines={setLines}
          catalog={catalog}
          currency={currency}
          locale={locale}
          taxRate={taxRate}
          errors={errors}
          noun="invoice"
          testId="invoice"
        />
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
            defaultValue={invoice?.message}
            className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body"
          />
        </Field>
        <Field id="terms" label="Terms">
          <textarea
            id="terms"
            name="terms"
            rows={3}
            maxLength={10000}
            defaultValue={invoice?.terms}
            className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body"
          />
        </Field>
        <Field id="internalNotes" label="Internal notes" hint="Never shown to the customer">
          <textarea
            id="internalNotes"
            name="internalNotes"
            rows={3}
            maxLength={10000}
            defaultValue={invoice?.internalNotes}
            className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body"
          />
        </Field>
      </section>
      <div className="flex gap-3">
        <PrimaryButton pending={pending}>
          {invoice ? 'Save invoice' : 'Create invoice'}
        </PrimaryButton>
        <Link
          href={invoice ? `/app/invoices/${invoice.id}` : '/app/invoices'}
          className={secondaryButton}
        >
          Cancel
        </Link>
      </div>
    </form>
  );
}
