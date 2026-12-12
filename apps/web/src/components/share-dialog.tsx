'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, Copy } from 'lucide-react';
import type { ShareLinkCreated } from '@fsm/contracts';
import { REPORT_SIGNATURE_INTENT_LABELS, REPORT_SIGNATURE_INTENTS } from '@fsm/domain';
import { fieldErrors, sendJson } from '@/lib/client-api';
import { primaryButton, secondaryButton } from './ui';

const input = 'h-10 rounded-md border border-border-strong bg-surface px-3 text-body';
const EXPIRY_CHOICES = [
  [7, '7 days'],
  [30, '30 days'],
  [90, '90 days'],
  [365, '1 year'],
] as const;

export type ShareTarget =
  | { kind: 'report'; reportId: string; revision: number }
  | { kind: 'gallery'; items: { mediaId: string }[] };

/**
 * VIS-019: creates an expiring share link. The link is shown once, since only a hash of its
 * token is kept; the passcode, if any, is passed on by the sender separately.
 */
export function ShareDialog({
  organizationId,
  projectId,
  target,
  defaultTitle,
  onCancel,
  onCreated,
}: {
  organizationId: string;
  projectId: string;
  target: ShareTarget;
  defaultTitle: string;
  onCancel: () => void;
  onCreated: (created: ShareLinkCreated) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<ShareLinkCreated | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    ref.current?.showModal();
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setFailure(null);
    const passcode = String(form.get('passcode') ?? '');
    const result = await sendJson<ShareLinkCreated>(
      `/api/v1/projects/${projectId}/share-links`,
      {
        ...target,
        title: String(form.get('title') ?? ''),
        recipientEmail: String(form.get('recipientEmail') ?? '') || null,
        expiresInDays: Number(form.get('expiresInDays')),
        passcode: passcode || null,
        ...(target.kind === 'report'
          ? { signatureIntent: String(form.get('signatureIntent') ?? '') || null }
          : { watermark: form.get('watermark') === 'on' }),
      },
      { organizationId },
    );
    setBusy(false);
    if (result.ok) {
      setCreated(result.data);
      onCreated(result.data);
    } else if (result.status === 422) {
      setErrors(fieldErrors(result.problem));
    } else {
      setFailure(result.problem.detail ?? 'The link could not be created.');
    }
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="share-title"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      className="m-auto w-full max-w-lg rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40"
    >
      {created ? (
        <div className="grid gap-3">
          <h2 id="share-title" className="text-title-sm font-semibold">
            Link created
          </h2>
          <p className="text-body">
            {created.emailed
              ? `We are emailing the link to ${created.link.recipientEmail}. You can also copy it now.`
              : 'Copy the link now and send it to your customer.'}{' '}
            For security it is not shown again.
          </p>
          <label htmlFor="share-url" className="text-label font-medium">
            Share link
          </label>
          <div className="flex gap-2">
            <input
              id="share-url"
              readOnly
              value={created.url}
              data-testid="share-url"
              onFocus={(e) => e.currentTarget.select()}
              className={`${input} min-w-0 flex-1 font-mono text-label`}
            />
            <button
              type="button"
              className={secondaryButton}
              onClick={() => void copy(created.url)}
            >
              {copied ? (
                <Check aria-hidden="true" className="size-4" />
              ) : (
                <Copy aria-hidden="true" className="size-4" />
              )}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          {created.link.hasPasscode ? (
            <p className="text-label text-secondary">
              The link needs the passcode you chose. Share it separately, for example by phone.
            </p>
          ) : null}
          <div className="flex justify-end">
            <button type="button" className={primaryButton} onClick={onCancel}>
              Done
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="grid gap-3">
          <h2 id="share-title" className="text-title-sm font-semibold">
            {target.kind === 'report'
              ? `Share revision ${target.revision}`
              : `Share ${target.items.length} ${target.items.length === 1 ? 'photo' : 'photos'}`}
          </h2>
          <Labelled id="share-link-title" label="Title the customer sees" error={errors.title}>
            <input
              id="share-link-title"
              name="title"
              required
              maxLength={200}
              defaultValue={defaultTitle}
              className={input}
            />
          </Labelled>
          <Labelled id="share-recipient" label="Email to (optional)" error={errors.recipientEmail}>
            <input
              id="share-recipient"
              name="recipientEmail"
              type="email"
              autoComplete="off"
              className={input}
            />
          </Labelled>
          <Labelled id="share-expiry" label="Link works for" error={errors.expiresInDays}>
            <select id="share-expiry" name="expiresInDays" defaultValue={30} className={input}>
              {EXPIRY_CHOICES.map(([days, label]) => (
                <option key={days} value={days}>
                  {label}
                </option>
              ))}
            </select>
          </Labelled>
          <Labelled
            id="share-passcode"
            label="Passcode (optional)"
            hint="At least 4 characters. Not included in the email."
            error={errors.passcode}
          >
            <input
              id="share-passcode"
              name="passcode"
              type="text"
              autoComplete="off"
              maxLength={64}
              className={input}
            />
          </Labelled>
          {target.kind === 'report' ? (
            <Labelled
              id="share-signature"
              label="Ask the customer to sign"
              hint="They sign on the shared page; the signature is kept with this revision."
              error={errors.signatureIntent}
            >
              <select id="share-signature" name="signatureIntent" defaultValue="" className={input}>
                <option value="">No signature</option>
                {REPORT_SIGNATURE_INTENTS.map((i) => (
                  <option key={i} value={i}>
                    {REPORT_SIGNATURE_INTENT_LABELS[i]}
                  </option>
                ))}
              </select>
            </Labelled>
          ) : (
            <div className="grid gap-0.5">
              <label className="flex items-center gap-2 text-body">
                <input
                  type="checkbox"
                  name="watermark"
                  className="size-4"
                  aria-describedby="share-watermark-hint"
                />
                Show our logo on the photos
              </label>
              <p id="share-watermark-hint" className="text-caption text-secondary">
                Uses the watermark under Settings → Business. Photos appear once their copy is made.
              </p>
            </div>
          )}
          {failure || errors.items ? (
            <p role="alert" className="text-label text-danger">
              {failure ?? errors.items}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <button type="button" className={secondaryButton} onClick={onCancel}>
              Cancel
            </button>
            <button type="submit" className={primaryButton} disabled={busy}>
              {busy ? 'Creating…' : 'Create link'}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}

function Labelled({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className="text-label font-medium">
        {label}
      </label>
      {children}
      {hint ? <span className="text-caption text-secondary">{hint}</span> : null}
      {error ? (
        <span role="alert" className="text-caption text-danger">
          {error}
        </span>
      ) : null}
    </div>
  );
}
