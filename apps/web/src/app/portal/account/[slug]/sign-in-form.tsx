'use client';

import { useState, type FormEvent } from 'react';
import { MailCheck } from 'lucide-react';
import { Field, FormAlert, PrimaryButton, TextInput } from '@/components/form';
import { fieldErrors, sendJson } from '@/lib/client-api';

/**
 * CUS-005: asks for a sign-in link. The answer is the same whether or not the address is on
 * file, so this also serves as account recovery: anyone who can read the mailbox can get in.
 */
export function PortalSignInForm({ slug }: { slug: string }) {
  const [pending, setPending] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | undefined>();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get('email') ?? '').trim();
    setPending(true);
    setError(null);
    setEmailError(undefined);
    const result = await sendJson(`/api/v1/public/portal/${encodeURIComponent(slug)}/sign-in`, {
      email,
    });
    setPending(false);
    if (result.ok) {
      setSentTo(email);
      return;
    }
    if (result.status === 422) {
      setEmailError(fieldErrors(result.problem).email ?? 'Enter a valid email address');
      return;
    }
    setError(
      result.status === 429
        ? 'Too many attempts. Wait a few minutes and try again.'
        : (result.problem.detail ?? 'Something went wrong. Try again.'),
    );
  }

  if (sentTo) {
    return (
      <div role="status" className="grid gap-2">
        <p className="flex items-center gap-2 text-body font-medium">
          <MailCheck aria-hidden="true" className="size-5 text-success" />
          Check your email
        </p>
        <p className="text-body text-secondary">
          If {sentTo} is on file with us, a sign-in link is on its way. It works once and expires in
          20 minutes.
        </p>
        <button
          type="button"
          className="justify-self-start text-label text-brand underline"
          onClick={() => setSentTo(null)}
        >
          Use a different email
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-4">
      {error ? <FormAlert>{error}</FormAlert> : null}
      <Field
        id="email"
        label="Email"
        error={emailError}
        hint="The address we have for you. We will email you a link to sign in; no password needed."
      >
        <TextInput
          id="email"
          type="email"
          autoComplete="email"
          required
          error={emailError}
          hint="The address we have for you. We will email you a link to sign in; no password needed."
        />
      </Field>
      <PrimaryButton pending={pending}>
        {pending ? 'Sending…' : 'Email me a sign-in link'}
      </PrimaryButton>
    </form>
  );
}
