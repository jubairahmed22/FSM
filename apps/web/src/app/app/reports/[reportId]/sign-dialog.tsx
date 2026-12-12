'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ReportRevision, ReportSignature } from '@fsm/contracts';
import {
  REPORT_SIGNATURE_CONSENT,
  REPORT_SIGNATURE_INTENT_LABELS,
  REPORT_SIGNATURE_INTENTS,
  type ReportSignatureIntent,
} from '@fsm/domain';
import { primaryButton, secondaryButton } from '@/components/ui';
import { SignatureCanvas, type SignatureCanvasHandle } from '@/components/signature-canvas';
import { fieldErrors, sendJson } from '@/lib/client-api';

const STATEMENTS: Record<ReportSignatureIntent, string> = {
  approve: 'I have reviewed this report and approve it.',
  acknowledge: 'I confirm I have received this report.',
  accept_completion: 'I accept the work shown in this report as complete.',
};

const ROLE_LABELS = { customer: 'Customer', site_contact: 'Site contact', other: 'Other' };

const dialogClass =
  'm-auto w-full max-w-lg rounded-lg border border-border bg-surface p-5 text-primary shadow-[var(--fsm-shadow-overlay)] backdrop:bg-black/40';
const control = 'h-10 rounded-md border border-border-strong bg-surface px-3 text-body';

/**
 * VIS-025: the signer reads the statement, agrees to sign electronically and signs on screen.
 * The server records the exact PDF hash with the signature.
 */
export function SignDialog({
  organizationId,
  reportId,
  revision,
  onCancel,
  onSigned,
}: {
  organizationId: string;
  reportId: string;
  revision: number;
  onCancel: () => void;
  onSigned: (revision: ReportRevision) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const pad = useRef<SignatureCanvasHandle>(null);
  const [intent, setIntent] = useState<ReportSignatureIntent>('accept_completion');
  const [statement, setStatement] = useState(STATEMENTS.accept_completion);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    ref.current?.showModal();
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const signerName = String(data.get('signer-name') ?? '').trim();
    if (!signerName) return setError('Enter the signer’s name.');
    if (data.get('consent') !== 'on')
      return setError('The signer must agree to sign electronically.');
    const imagePng = pad.current?.toPngBase64();
    if (!imagePng) return setError('Ask the signer to sign in the box.');
    setBusy(true);
    setError(null);
    const r = await sendJson<ReportRevision>(
      `/api/v1/reports/${reportId}/revisions/${revision}/signatures`,
      {
        signerName,
        signerRole: String(data.get('signer-role') ?? 'customer'),
        intent,
        statement: statement.trim(),
        consent: true,
        imagePng,
      },
      { organizationId },
    );
    setBusy(false);
    if (r.ok) return onSigned(r.data);
    setError(
      Object.values(fieldErrors(r.problem))[0] ??
        r.problem.detail ??
        'The signature could not be saved.',
    );
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="sign-title"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      className={dialogClass}
    >
      <form onSubmit={(e) => void submit(e)} className="grid gap-3">
        <h2 id="sign-title" className="text-title-sm font-semibold">
          Sign revision {revision}
        </h2>
        <p className="text-caption text-secondary">
          Hand the screen to the signer. The signature is stored with this revision’s PDF and cannot
          be changed afterwards.
        </p>
        <label className="grid gap-1 text-label font-medium">
          Signer’s name
          <input name="signer-name" required maxLength={120} autoFocus className={control} />
        </label>
        <label className="grid gap-1 text-label font-medium">
          Signing as
          <select name="signer-role" defaultValue="customer" className={control}>
            {Object.entries(ROLE_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-label font-medium">
          Purpose
          <select
            name="intent"
            value={intent}
            onChange={(e) => {
              const next = e.target.value as ReportSignatureIntent;
              setIntent(next);
              setStatement(STATEMENTS[next]);
            }}
            className={control}
          >
            {REPORT_SIGNATURE_INTENTS.map((i) => (
              <option key={i} value={i}>
                {REPORT_SIGNATURE_INTENT_LABELS[i]}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-label font-medium">
          Statement the signer agrees to
          <textarea
            name="statement"
            value={statement}
            onChange={(e) => setStatement(e.target.value)}
            required
            rows={2}
            maxLength={2000}
            className="rounded-md border border-border-strong bg-surface px-3 py-2 text-body font-normal"
          />
        </label>
        <label className="flex items-start gap-2 text-body">
          <input type="checkbox" name="consent" className="mt-1 size-4" />
          <span>{REPORT_SIGNATURE_CONSENT}</span>
        </label>
        <div className="grid gap-1">
          <span className="text-label font-medium">Signature</span>
          <SignatureCanvas ref={pad} label="Signature box" />
          <button
            type="button"
            className={`${secondaryButton} justify-self-start`}
            onClick={() => pad.current?.clear()}
          >
            Clear signature
          </button>
        </div>
        {error ? (
          <p role="alert" className="text-label text-danger">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={secondaryButton}>
            Cancel
          </button>
          <button type="submit" disabled={busy} className={primaryButton}>
            {busy ? 'Saving…' : 'Save signature'}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** The full record of the signatures on a revision: what was signed, by whom and how. */
export function SignatureRecord({
  revision,
  onClose,
  formatInstant,
}: {
  revision: ReportRevision;
  onClose: () => void;
  formatInstant: (iso: string) => string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby="record-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className={dialogClass}
    >
      <div className="grid gap-3">
        <h2 id="record-title" className="text-title-sm font-semibold">
          Signatures on revision {revision.revision}
        </h2>
        {revision.signatureEvidence.map((s: ReportSignature) => (
          <article
            key={s.id}
            data-testid="signature-record"
            className="grid gap-1 rounded-md border border-border p-3 text-label"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- inline data URL */}
            <img
              src={s.image}
              alt={`Signature of ${s.signerName}`}
              className="h-20 w-auto self-start"
            />
            <p className="text-body font-medium">
              {s.signerName} · {ROLE_LABELS[s.signerRole]}
            </p>
            <p>{REPORT_SIGNATURE_INTENT_LABELS[s.intent]}</p>
            <p>“{s.statement}”</p>
            <p className="text-secondary">Consent: “{s.consentText}”</p>
            <p className="text-secondary">
              Signed {formatInstant(s.signedAt)}
              {s.capturedBy ? `, on ${s.capturedBy.name}’s device` : ''}
            </p>
            <p className="break-all text-caption text-secondary">
              PDF SHA-256: <span data-testid="signed-hash">{s.documentSha256}</span>
            </p>
            <p className="break-all text-caption text-secondary">
              Signature image SHA-256: {s.imageSha256}
            </p>
          </article>
        ))}
        <div className="flex justify-end">
          <button type="button" onClick={onClose} className={secondaryButton}>
            Close
          </button>
        </div>
      </div>
    </dialog>
  );
}
