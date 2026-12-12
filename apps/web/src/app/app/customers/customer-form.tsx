'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { Customer, CustomerSummary, CustomField } from '@fsm/contracts';
import { CustomFieldInputs, readCustomFields } from '@/components/custom-fields';
import { Field, FormAlert, PrimaryButton, Select, TextInput } from '@/components/form';
import { fieldErrors, getJson, sendJson } from '@/lib/client-api';

type Mode =
  | {
      kind: 'create';
      defaultCountry: string;
      /** ORG-005: offered when the caller can add customers to more than one branch. */
      branches?: { id: string; name: string }[];
    }
  | { kind: 'edit'; customer: Customer };

function DuplicateWarning({ matches }: { matches: CustomerSummary[] }) {
  return (
    <div
      role="status"
      className="rounded-md border border-warning/40 bg-warning-subtle px-3 py-2 text-label"
    >
      <p className="font-medium">
        {matches.length === 1 ? 'A customer' : `${matches.length} customers`} with this email or
        phone already {matches.length === 1 ? 'exists' : 'exist'}:
      </p>
      <ul className="mt-1 list-disc pl-5">
        {matches.map((m) => (
          <li key={m.id}>
            <Link
              href={`/app/customers/${m.id}`}
              target="_blank"
              className="font-medium text-brand underline"
            >
              {m.displayName}
            </Link>{' '}
            <span className="text-secondary">{[m.email, m.phone].filter(Boolean).join(' · ')}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** CRM-001 create and edit. Duplicate matches are shown live and must be acknowledged to save. */
export function CustomerForm({
  organizationId,
  mode,
  customFields = [],
}: {
  organizationId: string;
  mode: Mode;
  /** CRM-006: the organization's active customer fields. */
  customFields?: CustomField[];
}) {
  const router = useRouter();
  const existing = mode.kind === 'edit' ? mode.customer : null;
  const [customerType, setCustomerType] = useState<'individual' | 'business'>(
    existing?.customerType ?? 'individual',
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [duplicates, setDuplicates] = useState<CustomerSummary[]>([]);
  const [mustConfirm, setMustConfirm] = useState(false);
  const [addLocation, setAddLocation] = useState(false);

  async function checkDuplicates(form: HTMLFormElement) {
    const data = new FormData(form);
    const email = String(data.get('email') ?? '').trim();
    const phone = String(data.get('phone') ?? '').trim();
    if (!email && !phone) return setDuplicates([]);
    const params = new URLSearchParams();
    if (email) params.set('email', email);
    if (phone) params.set('phone', phone);
    if (existing) params.set('excludeId', existing.id);
    const result = await getJson<{ data: CustomerSummary[] }>(
      `/api/v1/customers/duplicates?${params}`,
      organizationId,
    );
    if (result.ok) setDuplicates(result.data.data);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? '').trim();
    const reason = text('duplicateReason');
    const body: Record<string, unknown> = {
      customerType,
      firstName: text('firstName'),
      lastName: text('lastName'),
      companyName: text('companyName'),
      email: text('email'),
      phone: text('phone'),
      tags: text('tags')
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      internalNotes: text('internalNotes'),
      serviceEmails: data.get('serviceEmails') === 'on',
      ...(reason ? { duplicateOverride: { reason } } : {}),
      customFields: readCustomFields(data, customFields, existing?.customFields),
    };
    if (existing) body.version = existing.version;
    if (data.get('branchId')) body.branchId = String(data.get('branchId'));
    if (!existing && addLocation) {
      body.location = {
        name: text('locationName'),
        line1: text('line1'),
        line2: text('line2'),
        city: text('city'),
        region: text('region'),
        postalCode: text('postalCode'),
        countryCode: text('countryCode').toUpperCase(),
        accessInstructions: text('accessInstructions'),
      };
    }

    setPending(true);
    setErrors({});
    setAlert(null);
    const result = existing
      ? await sendJson<Customer>(`/api/v1/customers/${existing.id}`, body, {
          method: 'PATCH',
          organizationId,
        })
      : await sendJson<Customer>('/api/v1/customers', body, { organizationId });
    setPending(false);
    if (result.ok) {
      router.push(`/app/customers/${result.data.id}`);
      router.refresh();
      return;
    }
    const problem = result.problem as typeof result.problem & { duplicates?: CustomerSummary[] };
    if (result.status === 409 && problem.code === 'possible_duplicate') {
      setDuplicates(problem.duplicates ?? []);
      setMustConfirm(true);
      setErrors({
        duplicateReason: 'Say why this is a different customer, or open the existing one.',
      });
    } else if (result.status === 422) {
      setErrors(fieldErrors(result.problem));
      setAlert('Some fields need attention.');
    } else {
      setAlert(result.problem.detail ?? 'The customer was not saved. Try again.');
    }
  }

  const e = (path: string) => errors[path];
  const section = 'grid gap-4 rounded-lg border border-border bg-surface p-4';

  return (
    <form onSubmit={onSubmit} className="grid max-w-3xl gap-6" noValidate>
      {alert ? <FormAlert>{alert}</FormAlert> : null}
      <section aria-labelledby="who-heading" className={section}>
        <h2 id="who-heading" className="text-title-sm font-semibold">
          Customer
        </h2>
        <fieldset className="flex gap-4">
          <legend className="mb-1 text-label font-medium">Type</legend>
          {(['individual', 'business'] as const).map((type) => (
            <label key={type} className="inline-flex items-center gap-2 text-body">
              <input
                type="radio"
                name="customerType"
                value={type}
                checked={customerType === type}
                onChange={() => setCustomerType(type)}
                className="size-4"
              />
              {type === 'individual' ? 'Person' : 'Business'}
            </label>
          ))}
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          {customerType === 'business' ? (
            <div className="sm:col-span-2">
              <Field id="companyName" label="Company name" error={e('companyName')}>
                <TextInput
                  id="companyName"
                  defaultValue={existing?.companyName ?? ''}
                  autoComplete="organization"
                  error={e('companyName')}
                />
              </Field>
            </div>
          ) : null}
          <Field
            id="firstName"
            label={customerType === 'business' ? 'Contact first name (optional)' : 'First name'}
            error={e('firstName')}
          >
            <TextInput
              id="firstName"
              defaultValue={existing?.firstName ?? ''}
              autoComplete="given-name"
              error={e('firstName')}
            />
          </Field>
          <Field
            id="lastName"
            label={customerType === 'business' ? 'Contact last name (optional)' : 'Last name'}
            error={e('lastName')}
          >
            <TextInput
              id="lastName"
              defaultValue={existing?.lastName ?? ''}
              autoComplete="family-name"
              error={e('lastName')}
            />
          </Field>
          {customerType === 'individual' && e('companyName') ? (
            <p className="text-caption font-medium text-danger sm:col-span-2">{e('companyName')}</p>
          ) : null}
          <Field id="email" label="Email" error={e('email')}>
            <TextInput
              id="email"
              type="email"
              defaultValue={existing?.email ?? ''}
              error={e('email')}
              onBlur={(ev) => checkDuplicates(ev.currentTarget.form!)}
            />
          </Field>
          <Field id="phone" label="Phone" error={e('phone')}>
            <TextInput
              id="phone"
              type="tel"
              defaultValue={existing?.phone ?? ''}
              error={e('phone')}
              onBlur={(ev) => checkDuplicates(ev.currentTarget.form!)}
            />
          </Field>
        </div>
        {duplicates.length > 0 ? <DuplicateWarning matches={duplicates} /> : null}
        {mustConfirm ? (
          <Field
            id="duplicateReason"
            label="Why is this a different customer?"
            error={e('duplicateReason')}
          >
            <TextInput id="duplicateReason" error={e('duplicateReason')} maxLength={500} />
          </Field>
        ) : null}
        {mode.kind === 'create' && (mode.branches?.length ?? 0) > 1 ? (
          <Field id="branchId" label="Branch" error={e('branchId')}>
            <Select id="branchId" defaultValue={mode.branches![0]!.id} error={e('branchId')}>
              {mode.branches!.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
        <Field
          id="tags"
          label="Tags (optional)"
          hint="Separate with commas, e.g. vip, commercial"
          error={e('tags')}
        >
          <TextInput
            id="tags"
            defaultValue={existing?.tags.join(', ') ?? ''}
            hint="Separate with commas, e.g. vip, commercial"
            error={e('tags')}
          />
        </Field>
        <Field
          id="internalNotes"
          label="Internal notes (optional)"
          hint="Only your team sees these."
          error={e('internalNotes')}
        >
          <textarea
            id="internalNotes"
            name="internalNotes"
            rows={3}
            defaultValue={existing?.internalNotes ?? ''}
            aria-describedby="internalNotes-hint"
            className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body"
          />
        </Field>
        <label className="flex items-start gap-2 text-body">
          <input
            type="checkbox"
            name="serviceEmails"
            defaultChecked={existing?.serviceEmails ?? true}
            className="mt-1 size-4"
          />
          <span>
            Send visit reminders and service emails
            <span className="block text-label text-secondary">
              Untick if the customer asked not to get them. Quotes and invoices you send still go.
            </span>
          </span>
        </label>
        <CustomFieldInputs fields={customFields} values={existing?.customFields} errors={errors} />
      </section>

      {!existing ? (
        <section aria-labelledby="location-heading" className={section}>
          <div className="flex items-center justify-between gap-3">
            <h2 id="location-heading" className="text-title-sm font-semibold">
              Service location
            </h2>
            <label className="inline-flex items-center gap-2 text-label">
              <input
                type="checkbox"
                checked={addLocation}
                onChange={(ev) => setAddLocation(ev.target.checked)}
                className="size-4"
              />
              Add a service location now
            </label>
          </div>
          {addLocation ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="locationName" label="Location name (optional)" hint="e.g. Home, Warehouse">
                <TextInput id="locationName" hint="e.g. Home, Warehouse" />
              </Field>
              <Field id="line1" label="Street address" error={e('location.line1')}>
                <TextInput id="line1" autoComplete="address-line1" error={e('location.line1')} />
              </Field>
              <Field id="line2" label="Address line 2 (optional)">
                <TextInput id="line2" autoComplete="address-line2" />
              </Field>
              <Field id="city" label="City" error={e('location.city')}>
                <TextInput id="city" autoComplete="address-level2" error={e('location.city')} />
              </Field>
              <Field id="region" label="State or region (optional)">
                <TextInput id="region" autoComplete="address-level1" />
              </Field>
              <Field id="postalCode" label="Postal code (optional)">
                <TextInput id="postalCode" autoComplete="postal-code" />
              </Field>
              <Field id="countryCode" label="Country code" error={e('location.countryCode')}>
                <TextInput
                  id="countryCode"
                  maxLength={2}
                  defaultValue={mode.kind === 'create' ? mode.defaultCountry : ''}
                  error={e('location.countryCode')}
                />
              </Field>
              <Field
                id="accessInstructions"
                label="Access instructions (optional)"
                hint="Gate codes, parking, pets"
              >
                <TextInput id="accessInstructions" hint="Gate codes, parking, pets" />
              </Field>
            </div>
          ) : (
            <p className="text-label text-secondary">
              You can add locations later from the customer profile.
            </p>
          )}
        </section>
      ) : null}

      <div className="flex items-center gap-3">
        <PrimaryButton pending={pending}>
          {pending
            ? 'Saving…'
            : existing
              ? 'Save changes'
              : mustConfirm
                ? 'Create anyway'
                : 'Create customer'}
        </PrimaryButton>
        <Link
          href={existing ? `/app/customers/${existing.id}` : '/app/customers'}
          className="text-label font-medium text-brand underline"
        >
          Cancel
        </Link>
      </div>
    </form>
  );
}
