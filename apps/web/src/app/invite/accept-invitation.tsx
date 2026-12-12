'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { InvitationPreview } from '@fsm/contracts';
import { FormAlert, PrimaryButton } from '@/components/form';
import { sendJson, setActiveOrganization } from '@/lib/client-api';
import { clearFieldCache } from '@/lib/field-cache';

/**
 * The token arrives in the URL fragment (never sent to servers). While the invitee signs in or
 * creates an account it is kept in sessionStorage, so it never appears in a query string.
 */
const STORAGE_KEY = 'fsm.invitation-token';

type State =
  | { kind: 'loading' }
  | { kind: 'invalid'; message: string }
  | { kind: 'ready'; token: string; preview: InvitationPreview };

export function AcceptInvitation({ signedInEmail }: { signedInEmail: string | null }) {
  const router = useRouter();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fromHash = window.location.hash.slice(1);
    if (fromHash) {
      window.sessionStorage.setItem(STORAGE_KEY, fromHash);
      window.history.replaceState(null, '', '/invite');
    }
    const token = fromHash || window.sessionStorage.getItem(STORAGE_KEY);
    if (!token) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setState({
        kind: 'invalid',
        message: 'This invitation link is incomplete. Open the link from your email again.',
      });
      return;
    }
    void sendJson<InvitationPreview>('/api/v1/invitations/preview', { token }).then((result) => {
      if (result.ok) setState({ kind: 'ready', token, preview: result.data });
      else
        setState({
          kind: 'invalid',
          message: 'This invitation link is not valid. Ask for a new invitation.',
        });
    });
  }, []);

  async function accept(token: string) {
    setPending(true);
    setError(null);
    const result = await sendJson<{ organizationId: string }>('/api/v1/invitations/accept', {
      token,
    });
    if (result.ok) {
      window.sessionStorage.removeItem(STORAGE_KEY);
      setActiveOrganization(result.data.organizationId);
      router.push('/app/overview');
      router.refresh();
      return;
    }
    setPending(false);
    setError(result.problem.detail ?? 'The invitation could not be accepted. Try again.');
  }

  async function switchAccount() {
    await sendJson('/api/auth/sign-out', {});
    await clearFieldCache();
    router.refresh();
  }

  if (state.kind === 'loading') {
    return <p role="status">Checking your invitation…</p>;
  }
  if (state.kind === 'invalid') {
    return (
      <div className="flex flex-col gap-3">
        <h1 className="text-title font-semibold">Invitation not found</h1>
        <FormAlert>{state.message}</FormAlert>
      </div>
    );
  }

  const { preview, token } = state;
  const closed =
    preview.status === 'expired'
      ? 'This invitation has expired. Ask whoever invited you to send a new one.'
      : preview.status !== 'pending'
        ? 'This invitation is no longer valid.'
        : null;
  const wrongAccount =
    signedInEmail !== null && signedInEmail.toLowerCase() !== preview.email.toLowerCase();

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-title font-semibold">Join {preview.organizationDisplayName}</h1>
      <p className="text-body">
        {preview.inviterName} invited <strong>{preview.email}</strong> to join as {preview.roleName}
        .
      </p>
      {closed ? <FormAlert>{closed}</FormAlert> : null}
      {error ? <FormAlert>{error}</FormAlert> : null}
      {closed ? null : signedInEmail === null ? (
        <div className="flex flex-col gap-2">
          <Link
            href={`/sign-up?next=%2Finvite&email=${encodeURIComponent(preview.email)}`}
            className="inline-flex h-10 items-center justify-center rounded-md bg-brand px-4 font-medium text-brand-contrast hover:bg-brand-hover"
          >
            Create an account to join
          </Link>
          <Link
            href={`/sign-in?next=%2Finvite&email=${encodeURIComponent(preview.email)}`}
            className="text-center text-label font-medium text-brand underline"
          >
            I already have an account
          </Link>
        </div>
      ) : wrongAccount ? (
        <div className="flex flex-col gap-3">
          <FormAlert>
            You are signed in as {signedInEmail}. Sign in as {preview.email} to accept this
            invitation.
          </FormAlert>
          <button
            type="button"
            onClick={switchAccount}
            className="inline-flex h-10 items-center justify-center rounded-md border border-border px-4 font-medium hover:bg-surface-muted"
          >
            Sign out and switch account
          </button>
        </div>
      ) : (
        <PrimaryButton type="button" pending={pending} onClick={() => accept(token)}>
          Accept and join
        </PrimaryButton>
      )}
    </div>
  );
}
