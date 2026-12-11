'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import type { PublicEmailPreferences } from '@fsm/contracts';
import { FormAlert } from '@/components/form';
import { primaryButton, secondaryButton } from '@/components/ui';
import { sendJson } from '@/lib/client-api';

type State =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'error' }
  | { kind: 'ready'; prefs: PublicEmailPreferences };

const subscribe = (onChange: () => void) => {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
};
const readToken = () => decodeURIComponent(window.location.hash.slice(1));
/** The server never sees the fragment; null until the browser reads it. */
const serverToken = () => null;

export function EmailPreferences() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState(false);
  const token = useSyncExternalStore(subscribe, readToken, serverToken);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    void sendJson<PublicEmailPreferences>('/api/v1/public/email-preferences/view', { token }).then(
      (r) => {
        if (cancelled) return;
        if (r.ok) setState({ kind: 'ready', prefs: r.data });
        else setState({ kind: r.status === 404 || r.status === 422 ? 'missing' : 'error' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [token]);

  if (token === '' || state.kind === 'missing') {
    return (
      <Panel title="This link is not available">
        <p className="mt-2 text-body text-secondary">
          Use the link at the bottom of a recent email, or reply to that email and ask to stop.
        </p>
      </Panel>
    );
  }
  if (token === null || state.kind === 'loading') {
    return (
      <p role="status" className="text-body text-secondary">
        Loading your email preferences…
      </p>
    );
  }
  if (state.kind === 'error') {
    return (
      <Panel title="Something went wrong">
        <p className="mt-2 text-body text-secondary">
          Your preferences could not be loaded. Reload to try again.
        </p>
      </Panel>
    );
  }

  const { prefs } = state;
  async function change(serviceEmails: boolean) {
    setSaving(true);
    setFailed(false);
    const r = await sendJson<PublicEmailPreferences>('/api/v1/public/email-preferences', {
      token,
      serviceEmails,
    });
    setSaving(false);
    if (!r.ok) return setFailed(true);
    setSaved(true);
    setState({ kind: 'ready', prefs: r.data });
  }

  return (
    <Panel title={`Emails from ${prefs.organizationName}`}>
      <p className="mt-2 text-body" role="status" data-testid="email-preference-state">
        {prefs.serviceEmails
          ? saved
            ? 'Done. You will get service emails again.'
            : 'You get service emails, such as visit confirmations and request receipts.'
          : saved
            ? 'Done. You will no longer get service emails.'
            : 'You have turned service emails off.'}
      </p>
      <p className="mt-2 text-label text-secondary">
        Quotes, invoices and anything else {prefs.organizationName} sends you on purpose still
        arrive by email.
      </p>
      {failed ? (
        <div className="mt-4">
          <FormAlert>Your choice was not saved. Try again.</FormAlert>
        </div>
      ) : null}
      <div className="mt-5">
        {prefs.serviceEmails ? (
          <button
            type="button"
            className={primaryButton}
            disabled={saving}
            onClick={() => void change(false)}
          >
            Stop service emails
          </button>
        ) : (
          <button
            type="button"
            className={secondaryButton}
            disabled={saving}
            onClick={() => void change(true)}
          >
            Turn service emails back on
          </button>
        )}
      </div>
    </Panel>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-border bg-surface p-6">
      <h1 className="text-title-sm font-semibold">{title}</h1>
      {children}
    </div>
  );
}
