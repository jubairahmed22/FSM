'use client';

import { useState, type FormEvent } from 'react';
import { Field, FormAlert, PrimaryButton, Select, TextInput } from '@/components/form';
import { fieldErrors, sendJson } from '@/lib/client-api';

export function PublicRequestFormView({
  token,
  organizationName,
}: {
  token: string;
  organizationName: string;
}) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const e = (k: string) => errors[k];

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (k: string) => String(data.get(k) ?? '').trim();
    setPending(true);
    setErrors({});
    setAlert(null);
    const result = await sendJson(
      `/api/v1/public/request-forms/${encodeURIComponent(token)}/requests`,
      {
        name: text('name'),
        email: text('email'),
        phone: text('phone'),
        addressLine1: text('addressLine1'),
        city: text('city'),
        postalCode: text('postalCode'),
        description: text('description'),
        preferredDate: text('preferredDate') || null,
        preferredWindow: text('preferredWindow') || 'any',
        serviceEmails: data.get('serviceEmails') === 'on',
        website: text('website'),
      },
    );
    setPending(false);
    if (result.ok) return setSent(true);
    if (result.status === 422) {
      setErrors(fieldErrors(result.problem));
      setAlert('Please check the highlighted fields.');
    } else if (result.status === 429) {
      setAlert('We have received several requests from you recently. Please try again later.');
    } else {
      setAlert(result.problem.detail ?? 'Your request was not sent. Please try again.');
    }
  }

  if (sent) {
    return (
      <div role="status" className="rounded-lg border border-success/40 bg-success-subtle p-6">
        <h2 className="text-title-sm font-semibold text-success">
          Thank you — we have your request
        </h2>
        <p className="mt-2 text-body">{organizationName} will be in touch soon.</p>
      </div>
    );
  }

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className="grid gap-4 rounded-lg border border-border bg-surface p-6"
    >
      {alert ? <FormAlert>{alert}</FormAlert> : null}
      <Field id="name" label="Your name" error={e('name')}>
        <TextInput id="name" autoComplete="name" required maxLength={120} error={e('name')} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="email" label="Email" error={e('email')}>
          <TextInput id="email" type="email" autoComplete="email" required error={e('email')} />
        </Field>
        <Field id="phone" label="Phone (optional)" error={e('phone')}>
          <TextInput id="phone" type="tel" autoComplete="tel" error={e('phone')} />
        </Field>
      </div>
      <Field id="addressLine1" label="Address where the work is needed" error={e('addressLine1')}>
        <TextInput
          id="addressLine1"
          autoComplete="address-line1"
          required
          error={e('addressLine1')}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="city" label="Town or city" error={e('city')}>
          <TextInput id="city" autoComplete="address-level2" required error={e('city')} />
        </Field>
        <Field id="postalCode" label="Postcode (optional)" error={e('postalCode')}>
          <TextInput id="postalCode" autoComplete="postal-code" error={e('postalCode')} />
        </Field>
      </div>
      <Field id="description" label="What do you need?" error={e('description')}>
        <textarea
          id="description"
          name="description"
          required
          rows={5}
          maxLength={5000}
          aria-invalid={e('description') ? true : undefined}
          aria-describedby={e('description') ? 'description-error' : undefined}
          className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body aria-[invalid=true]:border-danger"
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="preferredDate" label="Preferred date (optional)" error={e('preferredDate')}>
          <TextInput id="preferredDate" type="date" error={e('preferredDate')} />
        </Field>
        <Field id="preferredWindow" label="Preferred time">
          <Select id="preferredWindow" defaultValue="any">
            <option value="any">Any time</option>
            <option value="morning">Morning</option>
            <option value="afternoon">Afternoon</option>
            <option value="evening">Evening</option>
          </Select>
        </Field>
      </div>
      <label className="flex items-start gap-3 text-body">
        <input
          type="checkbox"
          name="serviceEmails"
          defaultChecked
          className="mt-1 size-4"
          aria-describedby="serviceEmails-hint"
        />
        <span className="grid gap-0.5">
          <span>Email me updates about this request and my visits</span>
          <span id="serviceEmails-hint" className="text-label text-secondary">
            A receipt now, then visit confirmations. You can stop them at any time from a link in
            each email.
          </span>
        </span>
      </label>
      {/* Honeypot: invisible to people and assistive technology; bots tend to fill it in. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label htmlFor="website">Website</label>
        <input id="website" name="website" tabIndex={-1} autoComplete="off" />
      </div>
      <PrimaryButton pending={pending}>{pending ? 'Sending…' : 'Send request'}</PrimaryButton>
      <p className="text-caption text-secondary">
        We use these details only to respond to your request.
      </p>
    </form>
  );
}
