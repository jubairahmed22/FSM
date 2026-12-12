'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { CollaborationPreview, CollaborationSummary } from '@fsm/contracts';
import { COLLABORATOR_CAPABILITY_LABELS } from '@fsm/domain';
import { FormAlert, PrimaryButton } from '@/components/form';
import { sendJson } from '@/lib/client-api';
import { clearFieldCache } from '@/lib/field-cache';

/**
 * VIS-020. The token arrives in the URL fragment (never sent to servers) and is kept in
 * sessionStorage while the invitee signs in or creates an account.
 */
const STORAGE_KEY = 'fsm.collaboration-token';
const HERE = '/collaborate/accept';

type State =
  | { kind: 'loading' }
  | { kind: 'invalid'; message: string }
  | { kind: 'ready'; token: string; preview: CollaborationPreview };

export function AcceptCollaboration({ signedInEmail }: { signedInEmail: string | null }) {
  const router = useRouter();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fromHash = window.location.hash.slice(1);
    if (fromHash) {
      window.sessionStorage.setItem(STORAGE_KEY, fromHash);
      window.history.replaceState(null, '', HERE);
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
    void sendJson<CollaborationPreview>('/api/v1/collaborations/preview', { token }).then((r) => {
      if (r.ok) setState({ kind: 'ready', token, preview: r.data });
      else
        setState({
          kind: 'invalid',
          message: 'This invitation link is not valid any more. Ask for a new invitation.',
        });
    });
  }, []);

  async function accept(token: string) {
    setPending(true);
    setError(null);
    const r = await sendJson<CollaborationSummary>('/api/v1/collaborations/accept', { token });
    if (r.ok) {
      window.sessionStorage.removeItem(STORAGE_KEY);
      router.push(`/collaborate/${r.data.id}`);
      return;
    }
    setPending(false);
    setError(r.problem.detail ?? 'The invitation could not be accepted. Try again.');
  }

  async function switchAccount() {
    await sendJson('/api/auth/sign-out', {});
    await clearFieldCache();
    router.refresh();
  }

  if (state.kind === 'loading') return <p role="status">Checking your invitation…</p>;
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
      : preview.status !== 'invited'
        ? 'This invitation is no longer valid.'
        : null;
  const wrongAccount =
    signedInEmail !== null && signedInEmail.toLowerCase() !== preview.email.toLowerCase();
  const next = encodeURIComponent(HERE);
  const email = encodeURIComponent(preview.email);

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-title font-semibold">{preview.projectName}</h1>
      <p className="text-body">
        {preview.inviterName} at {preview.organizationName} invited <strong>{preview.email}</strong>{' '}
        to this project.
      </p>
      <ul className="list-inside list-disc text-body text-secondary">
        <li>See the project&rsquo;s photos</li>
        {preview.capabilities.map((c) => (
          <li key={c}>{COLLABORATOR_CAPABILITY_LABELS[c]}</li>
        ))}
      </ul>
      {closed ? <FormAlert>{closed}</FormAlert> : null}
      {error ? <FormAlert>{error}</FormAlert> : null}
      {closed ? null : signedInEmail === null ? (
        <div className="flex flex-col gap-2">
          <Link
            href={`/sign-up?next=${next}&email=${email}`}
            className="inline-flex h-10 items-center justify-center rounded-md bg-brand px-4 font-medium text-brand-contrast hover:bg-brand-hover"
          >
            Create an account to continue
          </Link>
          <Link
            href={`/sign-in?next=${next}&email=${email}`}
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
          Accept and open the project
        </PrimaryButton>
      )}
    </div>
  );
}
