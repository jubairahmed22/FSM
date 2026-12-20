'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Copy, Link2Off, RotateCcw, Send, Share2 } from 'lucide-react';
import type { Quote, QuoteShared } from '@fsm/contracts';
import { checkQuoteAction } from '@fsm/domain';
import { useFeedback } from '@/components/feedback';
import { FormAlert } from '@/components/form';
import { primaryButton, secondaryButton } from '@/components/ui';
import { fieldErrors, sendJson } from '@/lib/client-api';

/** QUO-003: send, share or turn off the customer link; revise an issued quote (C-1). */
export function SharingActions({
  organizationId,
  quote,
  customerEmail,
  canSend,
  sendBlocked = false,
  canRevise,
}: {
  organizationId: string;
  quote: Quote;
  customerEmail: string | null;
  canSend: boolean;
  /** True while the quote waits for internal approval the user cannot give. */
  sendBlocked?: boolean;
  canRevise: boolean;
}) {
  const router = useRouter();
  const { toast, confirm } = useFeedback();
  const [dialog, setDialog] = useState<'send' | 'share' | null>(null);
  const [shared, setShared] = useState<QuoteShared | null>(null);
  const [busy, setBusy] = useState(false);

  const sendable = canSend && !sendBlocked && checkQuoteAction(quote.status, 'send').ok;
  const shareable = canSend && quote.issuedRevision > 0 && quote.status !== 'voided';
  const revisable = canRevise && checkQuoteAction(quote.status, 'revise').ok;

  async function revokeLink() {
    const ok = await confirm({
      title: 'Turn off the customer link?',
      body: 'The customer will no longer be able to open or answer this quote until you share a new link.',
      confirmLabel: 'Turn off link',
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    const result = await sendJson(`/api/v1/quotes/${quote.id}/link/revoke`, undefined, {
      organizationId,
    });
    setBusy(false);
    if (result.ok) {
      toast('The customer link is turned off.');
      router.refresh();
    } else toast(result.problem.detail ?? 'The link was not turned off.', 'error');
  }

  async function revise() {
    const ok = await confirm({
      title: `Revise ${quote.number}?`,
      body: `The quote becomes a draft again. Revision ${quote.issuedRevision} stays as issued, and the customer cannot answer until you send the new revision.`,
      confirmLabel: 'Revise quote',
    });
    if (!ok) return;
    setBusy(true);
    const result = await sendJson<Quote>(
      `/api/v1/quotes/${quote.id}/revise`,
      { version: quote.version },
      { organizationId },
    );
    setBusy(false);
    if (result.ok) {
      toast(`${quote.number} is a draft again.`);
      router.push(`/app/quotes/${quote.id}/edit`);
      router.refresh();
    } else {
      toast(result.problem.detail ?? 'The quote was not reopened.', 'error');
      if (result.status === 409) router.refresh();
    }
  }

  if (!sendable && !shareable && !revisable) return null;
  return (
    <>
      {sendable ? (
        <button type="button" onClick={() => setDialog('send')} className={primaryButton}>
          <Send aria-hidden="true" className="size-4" />
          Send quote
        </button>
      ) : null}
      {shareable ? (
        <button type="button" onClick={() => setDialog('share')} className={secondaryButton}>
          <Share2 aria-hidden="true" className="size-4" />
          {quote.link ? 'New link' : 'Share link'}
        </button>
      ) : null}
      {shareable && quote.link ? (
        <button type="button" disabled={busy} onClick={revokeLink} className={secondaryButton}>
          <Link2Off aria-hidden="true" className="size-4" />
          Turn off link
        </button>
      ) : null}
      {revisable ? (
        <button type="button" disabled={busy} onClick={revise} className={secondaryButton}>
          <RotateCcw aria-hidden="true" className="size-4" />
          Revise
        </button>
      ) : null}
      {dialog ? (
        <SendDialog
          mode={dialog}
          organizationId={organizationId}
          quote={quote}
          defaultEmail={customerEmail}
          onClose={() => setDialog(null)}
          onDone={(result) => {
            setDialog(null);
            setShared(result);
            router.refresh();
          }}
        />
      ) : null}
      {shared ? <LinkDialog shared={shared} onClose={() => setShared(null)} /> : null}
    </>
  );
}

function useModal() {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return ref;
}

const dialogClass =
  'm-auto w-full max-w-md rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40';

function SendDialog({
  mode,
  organizationId,
  quote,
  defaultEmail,
  onClose,
  onDone,
}: {
  mode: 'send' | 'share';
  organizationId: string;
  quote: Quote;
  defaultEmail: string | null;
  onClose: () => void;
  onDone: (shared: QuoteShared) => void;
}) {
  const ref = useModal();
  const [emailIt, setEmailIt] = useState(Boolean(defaultEmail));
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = emailIt ? String(new FormData(e.currentTarget).get('email') ?? '').trim() : null;
    setPending(true);
    setError(null);
    const result = await sendJson<QuoteShared>(
      `/api/v1/quotes/${quote.id}/${mode}`,
      mode === 'send' ? { version: quote.version, email } : { email },
      { organizationId },
    );
    setPending(false);
    if (result.ok) onDone(result.data);
    else if (result.status === 422)
      setError(
        fieldErrors(result.problem).email ??
          result.problem.errors?.[0]?.message ??
          'Check the details.',
      );
    else setError(result.problem.detail ?? 'The quote was not sent. Try again.');
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="send-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className={dialogClass}
    >
      <form onSubmit={submit} className="grid gap-3">
        <h2 id="send-title" className="text-title-sm font-semibold">
          {mode === 'send' ? `Send ${quote.number}` : `New link for ${quote.number}`}
        </h2>
        <p className="text-label text-secondary">
          {mode === 'send'
            ? `This issues revision ${quote.issuedRevision + 1}, which can no longer be edited, and creates a private link for the customer to view and approve it.`
            : 'This replaces the current customer link; the old link stops working.'}
        </p>
        {error ? <FormAlert>{error}</FormAlert> : null}
        <label className="flex items-center gap-2 text-body">
          <input
            type="checkbox"
            checked={emailIt}
            onChange={(e) => setEmailIt(e.target.checked)}
            className="size-4"
          />
          Email the link to the customer
        </label>
        {emailIt ? (
          <label className="grid gap-1 text-label font-medium">
            Email address
            <input
              type="email"
              name="email"
              required
              autoFocus
              defaultValue={defaultEmail ?? ''}
              className="h-10 rounded-md border border-border-strong bg-surface px-3 text-body font-normal"
            />
          </label>
        ) : (
          <p className="text-caption text-secondary">
            You will get a link to copy and send yourself.
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={secondaryButton}>
            Cancel
          </button>
          <button type="submit" disabled={pending} className={primaryButton}>
            {mode === 'send' ? 'Send quote' : 'Create link'}
          </button>
        </div>
      </form>
    </dialog>
  );
}

function LinkDialog({ shared, onClose }: { shared: QuoteShared; onClose: () => void }) {
  const ref = useModal();
  const { toast } = useFeedback();
  return (
    <dialog
      ref={ref}
      aria-labelledby="link-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className={dialogClass}
    >
      <div className="grid gap-3">
        <h2 id="link-title" className="text-title-sm font-semibold">
          {shared.emailed ? 'Quote emailed' : 'Customer link ready'}
        </h2>
        <p className="text-label text-secondary">
          This link is shown only now. Anyone with it can view and answer the quote, so share it
          only with the customer.
        </p>
        <label className="grid gap-1 text-label font-medium">
          Customer link
          <input
            readOnly
            value={shared.customerUrl}
            onFocus={(e) => e.currentTarget.select()}
            className="h-10 rounded-md border border-border-strong bg-surface-muted px-3 text-label font-normal"
          />
        </label>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            className={secondaryButton}
            onClick={() =>
              void navigator.clipboard
                .writeText(shared.customerUrl)
                .then(() => toast('Link copied.'))
                .catch(() => toast('Copy the link from the field instead.', 'error'))
            }
          >
            <Copy aria-hidden="true" className="size-4" />
            Copy link
          </button>
          <button type="button" onClick={onClose} className={primaryButton}>
            Done
          </button>
        </div>
      </div>
    </dialog>
  );
}
