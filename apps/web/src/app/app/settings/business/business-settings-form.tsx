'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { BusinessSettings } from '@fsm/contracts';
import { displayFormatter, PAYMENT_PROVIDER_LABELS } from '@fsm/domain';
import { Field, FormAlert, PrimaryButton, Select, TextInput } from '@/components/form';
import { useFeedback } from '@/components/feedback';
import { fieldErrors, sendJson } from '@/lib/client-api';
import { DocumentPreview, LogoUploader } from './branding';

const DOCUMENT_LABELS = {
  request: 'Requests',
  quote: 'Quotes',
  job: 'Jobs',
  invoice: 'Invoices',
} as const;

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

type Draft = Omit<BusinessSettings, 'updatedAt' | 'logoUrl' | 'nextDocumentNumbers'>;
type SaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved'; at: string }
  | { kind: 'error'; message: string };

/** A sample of how dates, times and money will look with the chosen settings (CFG-001). */
function formatPreview(draft: Draft) {
  const sample = new Date(Date.UTC(2026, 2, 14, 15, 30));
  try {
    const { locale, timezone, defaultCurrency } = draft.organization;
    // The same formatter every screen, email and document uses, so the preview cannot drift.
    const dates = displayFormatter({
      locale,
      timeZone: timezone,
      dateFormat: draft.dateFormat,
      timeFormat: draft.timeFormat,
    });
    const date = dates.date(sample);
    const time = dates.time(sample);
    const money = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: defaultCurrency,
    }).format(1234.5);
    return `${date} · ${time} · ${money}`;
  } catch {
    return 'Preview unavailable for these values.';
  }
}

export function BusinessSettingsForm({
  organizationId,
  initial,
  canManage,
}: {
  organizationId: string;
  initial: BusinessSettings;
  canManage: boolean;
}) {
  const router = useRouter();
  const { toast } = useFeedback();
  const [draft, setDraft] = useState<Draft>(() => toDraft(initial));
  /** What the server last confirmed, to tell whether anything is unsaved. */
  const [saved, setSaved] = useState<Draft>(() => toDraft(initial));
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  useEffect(() => {
    if (!dirty) return;
    // Ask before leaving the page with unsaved changes.
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const [logoUrl, setLogoUrl] = useState(initial.logoUrl);
  const [nextNumbers, setNextNumbers] = useState(() => ({
    numbers: initial.nextDocumentNumbers,
    prefixes: initial.documentPrefixes,
  }));
  /** The saved counter with the prefix being typed, e.g. "ACME-0042". */
  const nextNumber = (type: keyof typeof DOCUMENT_LABELS) =>
    `${draft.documentPrefixes[type]}${nextNumbers.numbers[type].slice(nextNumbers.prefixes[type].length)}`;
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [state, setState] = useState<SaveState>({ kind: 'idle' });
  const timeZones = useMemo(() => Intl.supportedValuesOf('timeZone'), []);
  const currencies = useMemo(() => Intl.supportedValuesOf('currency'), []);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setState({ kind: 'idle' });
  };
  const setOrg = (key: keyof Draft['organization'], value: string) =>
    set('organization', { ...draft.organization, [key]: value });
  const setDay = (index: number, patch: Partial<Draft['businessHours'][number]>) =>
    set(
      'businessHours',
      draft.businessHours.map((d, i) => (i === index ? { ...d, ...patch } : d)),
    );
  const address = draft.serviceAddress ?? {
    line1: '',
    city: '',
    countryCode: draft.organization.countryCode,
  };
  const setAddress = (key: string, value: string) =>
    set('serviceAddress', { ...address, [key]: value });

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setState({ kind: 'saving' });
    setErrors({});
    const { organization, ...rest } = draft;
    const { slug: _slug, ...organizationFields } = organization;
    const blankAddress = !address.line1 && !address.city;
    const result = await sendJson<BusinessSettings>(
      '/api/v1/settings/business',
      { ...rest, organization: organizationFields, serviceAddress: blankAddress ? null : address },
      { method: 'PUT', organizationId },
    );
    if (result.ok) {
      setDraft(toDraft(result.data));
      setSaved(toDraft(result.data));
      setNextNumbers({
        numbers: result.data.nextDocumentNumbers,
        prefixes: result.data.documentPrefixes,
      });
      setState({
        kind: 'saved',
        at: displayFormatter({
          locale: result.data.organization.locale,
          timeZone: result.data.organization.timezone,
          dateFormat: result.data.dateFormat,
          timeFormat: result.data.timeFormat,
        }).time(result.data.updatedAt),
      });
      toast('Settings saved.');
      router.refresh();
      return;
    }
    if (result.status === 422) {
      setErrors(fieldErrors(result.problem));
      setState({ kind: 'error', message: 'Some fields need attention.' });
    } else {
      setState({
        kind: 'error',
        message: result.problem.detail ?? 'Settings were not saved. Try again.',
      });
    }
  }

  const e = (path: string) => errors[path];
  const section = 'grid gap-4 rounded-lg border border-border bg-surface p-4';

  return (
    <form onSubmit={onSubmit} className="grid gap-6">
      {!canManage ? (
        <p className="rounded-md border border-border bg-surface-muted px-3 py-2 text-label text-secondary">
          You can view these settings. Only an owner or admin can change them.
        </p>
      ) : null}
      {state.kind === 'error' ? <FormAlert>{state.message}</FormAlert> : null}

      <fieldset disabled={!canManage} className="grid gap-6">
        <section aria-labelledby="business-heading" className={section}>
          <h2 id="business-heading" className="text-title-sm font-semibold">
            Business
          </h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="displayName" label="Business name" error={e('organization.displayName')}>
              <TextInput
                id="displayName"
                required
                value={draft.organization.displayName}
                onChange={(ev) => setOrg('displayName', ev.target.value)}
                error={e('organization.displayName')}
              />
            </Field>
            <Field
              id="legalName"
              label="Legal name"
              hint="Shown on quotes and invoices."
              error={e('organization.name')}
            >
              <TextInput
                id="legalName"
                required
                value={draft.organization.name}
                onChange={(ev) => setOrg('name', ev.target.value)}
                hint="Shown on quotes and invoices."
                error={e('organization.name')}
              />
            </Field>
            <Field id="contactEmail" label="Contact email" error={e('contactEmail')}>
              <TextInput
                id="contactEmail"
                type="email"
                value={draft.contactEmail ?? ''}
                onChange={(ev) => set('contactEmail', ev.target.value)}
                error={e('contactEmail')}
              />
            </Field>
            <Field id="contactPhone" label="Contact phone" error={e('contactPhone')}>
              <TextInput
                id="contactPhone"
                type="tel"
                value={draft.contactPhone ?? ''}
                onChange={(ev) => set('contactPhone', ev.target.value)}
                error={e('contactPhone')}
              />
            </Field>
          </div>
        </section>

        <section aria-labelledby="address-heading" className={section}>
          <h2 id="address-heading" className="text-title-sm font-semibold">
            Business address
          </h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="line1" label="Address line 1" error={e('serviceAddress.line1')}>
              <TextInput
                id="line1"
                autoComplete="address-line1"
                value={address.line1}
                onChange={(ev) => setAddress('line1', ev.target.value)}
                error={e('serviceAddress.line1')}
              />
            </Field>
            <Field id="line2" label="Address line 2 (optional)">
              <TextInput
                id="line2"
                autoComplete="address-line2"
                value={address.line2 ?? ''}
                onChange={(ev) => setAddress('line2', ev.target.value)}
              />
            </Field>
            <Field id="city" label="City" error={e('serviceAddress.city')}>
              <TextInput
                id="city"
                autoComplete="address-level2"
                value={address.city}
                onChange={(ev) => setAddress('city', ev.target.value)}
                error={e('serviceAddress.city')}
              />
            </Field>
            <Field id="region" label="State or region (optional)">
              <TextInput
                id="region"
                autoComplete="address-level1"
                value={address.region ?? ''}
                onChange={(ev) => setAddress('region', ev.target.value)}
              />
            </Field>
            <Field id="postalCode" label="Postal code (optional)">
              <TextInput
                id="postalCode"
                autoComplete="postal-code"
                value={address.postalCode ?? ''}
                onChange={(ev) => setAddress('postalCode', ev.target.value)}
              />
            </Field>
            <Field id="addressCountry" label="Country code" error={e('serviceAddress.countryCode')}>
              <TextInput
                id="addressCountry"
                maxLength={2}
                value={address.countryCode}
                onChange={(ev) => setAddress('countryCode', ev.target.value.toUpperCase())}
                error={e('serviceAddress.countryCode')}
              />
            </Field>
          </div>
        </section>

        <section aria-labelledby="hours-heading" className={section}>
          <h2 id="hours-heading" className="text-title-sm font-semibold">
            Business hours
          </h2>
          <p className="text-label text-secondary">
            Open days make up your working week. Times are in {draft.organization.timezone}.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="sr-only">
                <tr>
                  <th scope="col">Day</th>
                  <th scope="col">Open</th>
                  <th scope="col">Opens</th>
                  <th scope="col">Closes</th>
                </tr>
              </thead>
              <tbody>
                {draft.businessHours.map((d, i) => {
                  const name = DAY_NAMES[i]!;
                  const endError = e(`businessHours.${i}.end`);
                  return (
                    <tr key={d.day} className="border-t border-border first:border-t-0">
                      <th scope="row" className="py-2 pr-3 font-medium">
                        {name}
                      </th>
                      <td className="py-2 pr-3">
                        <label className="inline-flex items-center gap-2 text-label">
                          <input
                            type="checkbox"
                            className="size-4"
                            checked={d.open}
                            onChange={(ev) => setDay(i, { open: ev.target.checked })}
                          />
                          Open<span className="sr-only"> on {name}</span>
                        </label>
                      </td>
                      <td className="py-2 pr-3">
                        <input
                          type="time"
                          aria-label={`${name} opens`}
                          disabled={!d.open}
                          value={d.start}
                          onChange={(ev) => setDay(i, { start: ev.target.value })}
                          className="h-9 rounded-md border border-border-strong bg-surface px-2 disabled:opacity-50"
                        />
                      </td>
                      <td className="py-2">
                        <input
                          type="time"
                          aria-label={`${name} closes`}
                          aria-invalid={endError ? true : undefined}
                          aria-describedby={endError ? `hours-${i}-error` : undefined}
                          disabled={!d.open}
                          value={d.end}
                          onChange={(ev) => setDay(i, { end: ev.target.value })}
                          className="h-9 rounded-md border border-border-strong bg-surface px-2 disabled:opacity-50 aria-[invalid=true]:border-danger"
                        />
                        {endError ? (
                          <p
                            id={`hours-${i}-error`}
                            className="text-caption font-medium text-danger"
                          >
                            {endError}
                          </p>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section aria-labelledby="invoice-heading" className={section}>
          <h2 id="invoice-heading" className="text-title-sm font-semibold">
            Invoice contact
          </h2>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field id="invoiceEmail" label="Billing email" error={e('invoiceEmail')}>
              <TextInput
                id="invoiceEmail"
                type="email"
                value={draft.invoiceEmail ?? ''}
                onChange={(ev) => set('invoiceEmail', ev.target.value)}
                error={e('invoiceEmail')}
              />
            </Field>
            <Field id="invoicePhone" label="Billing phone" error={e('invoicePhone')}>
              <TextInput
                id="invoicePhone"
                type="tel"
                value={draft.invoicePhone ?? ''}
                onChange={(ev) => set('invoicePhone', ev.target.value)}
                error={e('invoicePhone')}
              />
            </Field>
            <Field
              id="taxRegistrationNumber"
              label="Tax registration number"
              error={e('taxRegistrationNumber')}
            >
              <TextInput
                id="taxRegistrationNumber"
                value={draft.taxRegistrationNumber ?? ''}
                onChange={(ev) => set('taxRegistrationNumber', ev.target.value)}
                error={e('taxRegistrationNumber')}
              />
            </Field>
          </div>
        </section>

        <section aria-labelledby="regional-heading" className={section}>
          <h2 id="regional-heading" className="text-title-sm font-semibold">
            Regional formats and defaults
          </h2>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field id="timezone" label="Time zone" error={e('organization.timezone')}>
              <Select
                id="timezone"
                value={draft.organization.timezone}
                onChange={(ev) => setOrg('timezone', ev.target.value)}
                error={e('organization.timezone')}
              >
                {timeZones.map((tz) => (
                  <option key={tz}>{tz}</option>
                ))}
              </Select>
            </Field>
            <Field
              id="locale"
              label="Language and region"
              hint="e.g. en-US"
              error={e('organization.locale')}
            >
              <TextInput
                id="locale"
                value={draft.organization.locale}
                onChange={(ev) => setOrg('locale', ev.target.value)}
                hint="e.g. en-US"
                error={e('organization.locale')}
              />
            </Field>
            <Field
              id="currency"
              label="Currency"
              hint="Used for new quotes and invoices."
              error={e('organization.defaultCurrency')}
            >
              <Select
                id="currency"
                value={draft.organization.defaultCurrency}
                onChange={(ev) => setOrg('defaultCurrency', ev.target.value)}
                error={e('organization.defaultCurrency')}
              >
                {currencies.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </Select>
            </Field>
            <Field id="countryCode" label="Country code" error={e('organization.countryCode')}>
              <TextInput
                id="countryCode"
                maxLength={2}
                value={draft.organization.countryCode}
                onChange={(ev) => setOrg('countryCode', ev.target.value.toUpperCase())}
                error={e('organization.countryCode')}
              />
            </Field>
            <Field id="dateFormat" label="Date format">
              <Select
                id="dateFormat"
                value={draft.dateFormat}
                onChange={(ev) => set('dateFormat', ev.target.value as Draft['dateFormat'])}
              >
                <option value="locale">From language and region</option>
                <option value="dmy">DD/MM/YYYY</option>
                <option value="mdy">MM/DD/YYYY</option>
                <option value="ymd">YYYY-MM-DD</option>
              </Select>
            </Field>
            <Field id="timeFormat" label="Time format">
              <Select
                id="timeFormat"
                value={draft.timeFormat}
                onChange={(ev) => set('timeFormat', ev.target.value as Draft['timeFormat'])}
              >
                <option value="locale">From language and region</option>
                <option value="12h">12-hour</option>
                <option value="24h">24-hour</option>
              </Select>
            </Field>
            <Field
              id="defaultVisitMinutes"
              label="Default visit length (minutes)"
              error={e('defaultVisitMinutes')}
            >
              <TextInput
                id="defaultVisitMinutes"
                type="number"
                min={5}
                max={1440}
                step={5}
                value={draft.defaultVisitMinutes}
                onChange={(ev) => set('defaultVisitMinutes', Number(ev.target.value))}
                error={e('defaultVisitMinutes')}
              />
            </Field>
            <Field
              id="defaultTaxRate"
              label="Default tax rate (%)"
              hint="Applied to new quotes; each quote can change it"
              error={e('defaultTaxRate')}
            >
              <TextInput
                id="defaultTaxRate"
                inputMode="decimal"
                value={draft.defaultTaxRate}
                onChange={(ev) => set('defaultTaxRate', ev.target.value)}
                error={e('defaultTaxRate')}
              />
            </Field>
            <Field
              id="quoteValidityDays"
              label="Quotes valid for (days)"
              error={e('quoteValidityDays')}
            >
              <TextInput
                id="quoteValidityDays"
                type="number"
                min={1}
                max={365}
                value={draft.quoteValidityDays}
                onChange={(ev) => set('quoteValidityDays', Number(ev.target.value))}
                error={e('quoteValidityDays')}
              />
            </Field>
            <Field
              id="invoiceDueDays"
              label="Invoices due after (days)"
              hint="0 means due on receipt"
              error={e('invoiceDueDays')}
            >
              <TextInput
                id="invoiceDueDays"
                type="number"
                min={0}
                max={365}
                value={draft.invoiceDueDays}
                onChange={(ev) => set('invoiceDueDays', Number(ev.target.value))}
                error={e('invoiceDueDays')}
              />
            </Field>
            <Field
              id="depositPolicy"
              label="Quote deposits"
              hint="For quotes that ask for a deposit on approval"
              error={e('depositPolicy')}
            >
              <Select
                id="depositPolicy"
                value={draft.depositPolicy}
                onChange={(ev) =>
                  set('depositPolicy', ev.target.value as BusinessSettings['depositPolicy'])
                }
              >
                <option value="advisory">Track only — jobs can start before it is paid</option>
                <option value="before_job">Required before the job is created</option>
              </Select>
            </Field>
            <Field
              id="refundApprovalThreshold"
              label="Second approval for refunds of"
              hint="Refunds of this amount or more wait for an owner or admin other than the person asking. Leave empty for no approval step."
              error={e('refundApprovalThreshold')}
            >
              <TextInput
                id="refundApprovalThreshold"
                inputMode="decimal"
                placeholder="No approval step"
                value={draft.refundApprovalThreshold ?? ''}
                onChange={(ev) =>
                  set(
                    'refundApprovalThreshold',
                    ev.target.value.trim() === '' ? null : ev.target.value,
                  )
                }
                error={e('refundApprovalThreshold')}
              />
            </Field>
            <Field
              id="quoteApprovalThreshold"
              label="Internal approval for quotes of"
              hint="Quotes of this amount or more must be approved by someone with “Approve quotes internally” before they are sent. Leave empty for no approval step."
              error={e('quoteApprovalThreshold')}
            >
              <TextInput
                id="quoteApprovalThreshold"
                inputMode="decimal"
                placeholder="No approval step"
                value={draft.quoteApprovalThreshold ?? ''}
                onChange={(ev) =>
                  set(
                    'quoteApprovalThreshold',
                    ev.target.value.trim() === '' ? null : ev.target.value,
                  )
                }
                error={e('quoteApprovalThreshold')}
              />
            </Field>
            {draft.paymentProvider ? (
              <div className="grid content-start gap-1">
                <label className="inline-flex items-center gap-2 font-medium">
                  <input
                    id="onlinePayments"
                    type="checkbox"
                    className="size-4"
                    checked={draft.onlinePayments}
                    onChange={(ev) => set('onlinePayments', ev.target.checked)}
                  />
                  Let customers pay invoices online
                </label>
                <p className="text-label text-secondary">
                  Adds a pay button to the invoice page customers open from their link. Payments go
                  through {PAYMENT_PROVIDER_LABELS[draft.paymentProvider]} and count once the
                  provider confirms them.
                  {draft.paymentProvider === 'stripe'
                    ? ' Connect your Stripe account below first.'
                    : ''}
                </p>
              </div>
            ) : null}
          </div>
          <p className="text-label">
            <span className="text-secondary">Preview: </span>
            <span data-testid="format-preview">{formatPreview(draft)}</span>
          </p>
        </section>

        <section aria-labelledby="documents-heading" className={section}>
          <div>
            <h2 id="documents-heading" className="text-title-sm font-semibold">
              Documents and branding
            </h2>
            <p className="text-label text-secondary">
              Used on new quotes and invoices. Documents already sent keep what they were issued
              with.
            </p>
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="grid content-start gap-4">
              <LogoUploader
                organizationId={organizationId}
                logoUrl={logoUrl}
                onChange={setLogoUrl}
                disabled={!canManage}
              />
              <div className="grid gap-4 sm:grid-cols-2">
                {(Object.keys(DOCUMENT_LABELS) as (keyof typeof DOCUMENT_LABELS)[]).map((type) => (
                  <Field
                    key={type}
                    id={`prefix-${type}`}
                    label={`${DOCUMENT_LABELS[type]} prefix`}
                    hint={`Next: ${nextNumber(type)}`}
                    error={e(`documentPrefixes.${type}`)}
                  >
                    <TextInput
                      id={`prefix-${type}`}
                      maxLength={12}
                      value={draft.documentPrefixes[type]}
                      onChange={(ev) =>
                        set('documentPrefixes', {
                          ...draft.documentPrefixes,
                          [type]: ev.target.value,
                        })
                      }
                      hint={`Next: ${nextNumber(type)}`}
                      error={e(`documentPrefixes.${type}`)}
                    />
                  </Field>
                ))}
              </div>
              <Field
                id="documentFooter"
                label="Document footer"
                hint="Payment details, terms or a thank-you note. Up to 1,000 characters."
                error={e('documentFooter')}
              >
                <textarea
                  id="documentFooter"
                  name="documentFooter"
                  rows={4}
                  maxLength={1000}
                  value={draft.documentFooter ?? ''}
                  onChange={(ev) => set('documentFooter', ev.target.value)}
                  aria-invalid={e('documentFooter') ? true : undefined}
                  aria-describedby={
                    e('documentFooter') ? 'documentFooter-error' : 'documentFooter-hint'
                  }
                  className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body text-primary"
                />
              </Field>
            </div>
            <DocumentPreview
              settings={{ ...draft, serviceAddress: address.line1 ? address : null }}
              logoUrl={logoUrl}
              invoiceNumber={nextNumber('invoice')}
            />
          </div>
        </section>
      </fieldset>

      {canManage ? (
        // Pinned to the bottom of the screen while the form is in view, so saving never needs
        // a scroll to the end of a long page.
        <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-3 border-t border-border bg-surface/95 px-4 py-3 backdrop-blur md:mx-0 md:rounded-t-lg md:border-x">
          <PrimaryButton pending={state.kind === 'saving'}>
            {state.kind === 'saving' ? 'Saving…' : 'Save settings'}
          </PrimaryButton>
          {dirty && state.kind !== 'saving' ? (
            <button
              type="button"
              onClick={() => {
                setDraft(saved);
                setErrors({});
              }}
              className="h-10 rounded-md px-3 text-label font-medium text-secondary hover:bg-surface-muted hover:text-primary"
            >
              Discard changes
            </button>
          ) : null}
          <p role="status" className="text-label text-secondary">
            {state.kind === 'saved' && !dirty
              ? `Saved at ${state.at}.`
              : dirty
                ? 'You have unsaved changes.'
                : ''}
          </p>
        </div>
      ) : null}
    </form>
  );
}

function toDraft(settings: BusinessSettings): Draft {
  const { updatedAt: _u, logoUrl: _l, nextDocumentNumbers: _n, ...draft } = settings;
  return draft;
}
