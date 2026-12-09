'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import type { Invitation } from '@fsm/contracts';
import { Field, FormAlert, PrimaryButton, Select, TextInput } from '@/components/form';
import { fieldErrors, sendJson } from '@/lib/client-api';

export function InviteForm({
  organizationId,
  roles,
}: {
  organizationId: string;
  roles: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alert, setAlert] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setPending(true);
    setErrors({});
    setAlert(null);
    setNotice(null);
    const result = await sendJson<Invitation>(
      '/api/v1/invitations',
      { email: form.get('email'), roleId: form.get('roleId') },
      { organizationId },
    );
    setPending(false);
    if (result.ok) {
      setNotice(`Invitation sent to ${result.data.email}.`);
      formElement.reset();
      router.refresh();
      return;
    }
    if (result.status === 422 && result.problem.errors?.length) {
      setErrors(fieldErrors(result.problem));
    } else {
      setAlert(result.problem.detail ?? 'The invitation could not be sent. Try again.');
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      {alert ? <FormAlert>{alert}</FormAlert> : null}
      <p role="status" className="text-label font-medium text-success empty:hidden">
        {notice}
      </p>
      <div className="grid gap-3 sm:grid-cols-[1fr_14rem_auto] sm:items-end">
        <Field id="email" label="Email" error={errors.email}>
          <TextInput id="email" type="email" required autoComplete="off" error={errors.email} />
        </Field>
        <Field id="roleId" label="Role" error={errors.roleId}>
          <Select id="roleId" required defaultValue="" error={errors.roleId}>
            <option value="" disabled>
              Choose a role
            </option>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
        </Field>
        <PrimaryButton pending={pending}>Send invitation</PrimaryButton>
      </div>
    </form>
  );
}

export function InvitationActions({
  organizationId,
  invitation,
}: {
  organizationId: string;
  invitation: Invitation;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<'resend' | 'revoke' | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function act(action: 'resend' | 'revoke') {
    if (action === 'revoke' && !window.confirm(`Revoke the invitation to ${invitation.email}?`))
      return;
    setBusy(action);
    const result = await sendJson(
      `/api/v1/invitations/${invitation.id}/${action}`,
      {},
      { organizationId },
    );
    setBusy(null);
    setMessage(
      result.ok
        ? action === 'resend'
          ? 'New link sent.'
          : null
        : (result.problem.detail ?? 'Try again.'),
    );
    router.refresh();
  }

  const button =
    'inline-flex h-9 items-center rounded-md border border-border px-3 text-label font-medium hover:bg-surface-muted disabled:opacity-60';
  return (
    <div className="flex items-center gap-2">
      <span role="status" className="text-label text-secondary empty:hidden">
        {message}
      </span>
      <button
        type="button"
        className={button}
        disabled={busy !== null}
        onClick={() => act('resend')}
      >
        {busy === 'resend' ? 'Sending…' : 'Resend'}
        <span className="sr-only"> invitation to {invitation.email}</span>
      </button>
      <button
        type="button"
        className={`${button} text-danger`}
        disabled={busy !== null}
        onClick={() => act('revoke')}
      >
        {busy === 'revoke' ? 'Revoking…' : 'Revoke'}
        <span className="sr-only"> invitation to {invitation.email}</span>
      </button>
    </div>
  );
}
