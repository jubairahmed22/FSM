'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import type { Organization } from '@fsm/contracts';
import { Field, FormAlert, PrimaryButton, Select, TextInput } from '@/components/form';
import { fieldErrors, sendJson, setActiveOrganization } from '@/lib/client-api';

function slugify(value: string) {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63);
}

type Defaults = { timezone: string; locale: string; countryCode: string; currency: string };

const FALLBACK: Defaults = { timezone: 'UTC', locale: 'en-US', countryCode: 'US', currency: 'USD' };
const CURRENCY_BY_REGION: Record<string, string> = {
  US: 'USD',
  CA: 'CAD',
  GB: 'GBP',
  IE: 'EUR',
  AU: 'AUD',
  NZ: 'NZD',
  DE: 'EUR',
  FR: 'EUR',
  ES: 'EUR',
  IT: 'EUR',
  NL: 'EUR',
  BE: 'EUR',
  AT: 'EUR',
  PT: 'EUR',
  FI: 'EUR',
  IN: 'INR',
  BD: 'BDT',
  ZA: 'ZAR',
  SG: 'SGD',
  AE: 'AED',
  SE: 'SEK',
  NO: 'NOK',
  DK: 'DKK',
  CH: 'CHF',
  JP: 'JPY',
  MX: 'MXN',
  BR: 'BRL',
};

/** Best guess from the browser; the owner confirms every value before it is saved. */
function browserDefaults(): Defaults {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || FALLBACK.timezone;
  const locale = navigator.language || FALLBACK.locale;
  const region = new Intl.Locale(locale).maximize().region ?? FALLBACK.countryCode;
  return {
    timezone,
    locale,
    countryCode: region,
    currency: CURRENCY_BY_REGION[region] ?? FALLBACK.currency,
  };
}

/** ORG-001: create an organization with its legal name, slug and regional defaults. */
export function OnboardingForm({
  firstName,
  hasWorkspaces,
}: {
  firstName: string;
  hasWorkspaces: boolean;
}) {
  const router = useRouter();
  const [defaults, setDefaults] = useState<Defaults>(FALLBACK);
  const [displayName, setDisplayName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string | null>(null);

  useEffect(() => {
    // Intl and navigator only exist in the browser; read after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDefaults(browserDefaults());
  }, []);

  const timeZones = Intl.supportedValuesOf('timeZone');
  const currencies = Intl.supportedValuesOf('currency');

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setErrors({});
    setAlert(null);
    const form = new FormData(event.currentTarget);
    const result = await sendJson<Organization>('/api/v1/organizations', {
      name: form.get('name'),
      displayName: form.get('displayName'),
      slug: form.get('slug'),
      countryCode: String(form.get('countryCode') ?? '').toUpperCase(),
      defaultCurrency: form.get('defaultCurrency'),
      timezone: form.get('timezone'),
      locale: form.get('locale'),
    });
    if (result.ok) {
      setActiveOrganization(result.data.id);
      router.push('/app/overview');
      router.refresh();
      return;
    }
    setPending(false);
    if (result.status === 409) setErrors({ slug: 'That address is already taken. Try another.' });
    else if (result.status === 422) setErrors(fieldErrors(result.problem));
    else setAlert(result.problem.detail ?? 'We could not create the workspace. Try again.');
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" key={defaults.timezone}>
      <div>
        <h1 className="text-title font-semibold">Set up your workspace, {firstName}</h1>
        <p className="mt-1 text-body text-secondary">
          You will be the owner. You can change these details later in settings.
        </p>
      </div>
      {alert ? <FormAlert>{alert}</FormAlert> : null}
      <Field id="displayName" label="Business name" error={errors.displayName}>
        <TextInput
          id="displayName"
          required
          maxLength={100}
          value={displayName}
          error={errors.displayName}
          onChange={(e) => {
            setDisplayName(e.target.value);
            if (!slugEdited) setSlug(slugify(e.target.value));
          }}
        />
      </Field>
      <Field id="name" label="Legal name" hint="Shown on quotes and invoices." error={errors.name}>
        <TextInput
          id="name"
          required
          maxLength={200}

          hint="Shown on quotes and invoices."
          error={errors.name}
        />
      </Field>
      <Field
        id="slug"
        label="Workspace address"
        hint="Lowercase letters, digits and hyphens."
        error={errors.slug}
      >
        <TextInput
          id="slug"
          required
          value={slug}
          pattern="[a-z0-9][a-z0-9\-]{1,61}[a-z0-9]"
          hint="Lowercase letters, digits and hyphens."
          error={errors.slug}
          onChange={(e) => {
            setSlugEdited(true);
            setSlug(e.target.value);
          }}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          id="countryCode"
          label="Country code"
          hint="Two letters, e.g. US."
          error={errors.countryCode}
        >
          <TextInput
            id="countryCode"
            required
            maxLength={2}
            defaultValue={defaults.countryCode}
            hint="Two letters, e.g. US."
            error={errors.countryCode}
          />
        </Field>
        <Field id="defaultCurrency" label="Currency" error={errors.defaultCurrency}>
          <Select
            id="defaultCurrency"
            defaultValue={defaults.currency}
            error={errors.defaultCurrency}
          >
            {currencies.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
        <Field id="timezone" label="Time zone" error={errors.timezone}>
          <Select id="timezone" defaultValue={defaults.timezone} error={errors.timezone}>
            {timeZones.map((tz) => (
              <option key={tz}>{tz}</option>
            ))}
          </Select>
        </Field>
        <Field id="locale" label="Language and region" hint="e.g. en-US" error={errors.locale}>
          <TextInput
            id="locale"
            required
            defaultValue={defaults.locale}
            hint="e.g. en-US"
            error={errors.locale}
          />
        </Field>
      </div>
      <PrimaryButton pending={pending}>Create workspace</PrimaryButton>
      {hasWorkspaces ? (
        <Link
          href="/app/overview"
          className="text-center text-label font-medium text-brand underline"
        >
          Back to my workspace
        </Link>
      ) : null}
    </form>
  );
}
