'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { Field, FormAlert, PrimaryButton, TextInput } from '@/components/form';
import { sendJson } from '@/lib/client-api';
import { clearFieldCache } from '@/lib/field-cache';

/** Only same-site relative paths are followed after sign-in (no open redirects). */
function safeNext(value: string | null) {
  return value && value.startsWith('/') && !value.startsWith('//') ? value : '/app/overview';
}

export function AuthForm({ mode }: { mode: 'sign-in' | 'sign-up' }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = safeNext(searchParams.get('next'));
  const suggestedEmail = searchParams.get('email') ?? undefined;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Whoever signs in next must not see work saved for offline use by an earlier session
  // (TEC-007), including one that ended by expiring rather than signing out.
  useEffect(() => {
    void clearFieldCache();
  }, []);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    const payload =
      mode === 'sign-up'
        ? { name: form.get('name'), email: form.get('email'), password: form.get('password') }
        : { email: form.get('email'), password: form.get('password') };
    const result = await sendJson(`/api/auth/${mode}/email`, payload);
    if (result.ok) {
      router.push(next);
      router.refresh();
      return;
    }
    setPending(false);
    setError(
      result.status === 401
        ? 'That email and password do not match.'
        : result.status === 429
          ? 'Too many attempts. Wait a minute and try again.'
          : (result.problem.message ?? result.problem.detail ?? 'Something went wrong. Try again.'),
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate={false} className="flex flex-col gap-4">
      <h1 className="text-title font-semibold">
        {mode === 'sign-up' ? 'Create your account' : 'Sign in'}
      </h1>
      {error ? <FormAlert>{error}</FormAlert> : null}
      {mode === 'sign-up' ? (
        <Field id="name" label="Your name">
          <TextInput id="name" autoComplete="name" required maxLength={100} />
        </Field>
      ) : null}
      <Field id="email" label="Email">
        <TextInput
          id="email"
          type="email"
          autoComplete="email"
          required
          defaultValue={suggestedEmail}
        />
      </Field>
      <Field
        id="password"
        label="Password"
        hint={mode === 'sign-up' ? 'At least 12 characters.' : undefined}
      >
        <TextInput
          id="password"
          type="password"
          autoComplete={mode === 'sign-up' ? 'new-password' : 'current-password'}
          required
          minLength={mode === 'sign-up' ? 12 : undefined}
          hint={mode === 'sign-up' ? 'At least 12 characters.' : undefined}
        />
      </Field>
      <PrimaryButton pending={pending}>
        {mode === 'sign-up' ? 'Create account' : 'Sign in'}
      </PrimaryButton>
      <p className="text-center text-label text-secondary">
        {mode === 'sign-up' ? (
          <>
            Already have an account?{' '}
            <Link
              className="font-medium text-brand underline"
              href={`/sign-in?next=${encodeURIComponent(next)}`}
            >
              Sign in
            </Link>
          </>
        ) : (
          <>
            New here?{' '}
            <Link
              className="font-medium text-brand underline"
              href={`/sign-up?next=${encodeURIComponent(next)}`}
            >
              Create an account
            </Link>
          </>
        )}
      </p>
    </form>
  );
}
