'use client';

import { useRef, useState } from 'react';
import { LOGO_CONTENT_TYPES, LOGO_MAX_BYTES, type BusinessSettings } from '@fsm/contracts';
import { useFeedback } from '@/components/feedback';
import { sendJson } from '@/lib/client-api';

const ACCEPT = LOGO_CONTENT_TYPES.join(',');

/**
 * ORG-004 logo: the file goes straight to object storage through a presigned URL, then the API
 * checks size, type and content before it is used. Independent of the settings form's Save.
 */
export function LogoUploader({
  organizationId,
  logoUrl,
  onChange,
  disabled,
}: {
  organizationId: string;
  logoUrl: string | null;
  onChange: (logoUrl: string | null) => void;
  disabled: boolean;
}) {
  const { toast, confirm } = useFeedback();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File) {
    setError(null);
    if (!(LOGO_CONTENT_TYPES as readonly string[]).includes(file.type)) {
      return setError('Choose a PNG, JPEG or WebP image.');
    }
    if (file.size > LOGO_MAX_BYTES) return setError('Logos can be up to 2 MB.');
    setBusy(true);
    try {
      const presign = await sendJson<{
        uploadUrl: string;
        headers: Record<string, string>;
        uploadKey: string;
      }>(
        '/api/v1/settings/branding/logo/upload-url',
        { contentType: file.type, sizeBytes: file.size },
        { organizationId },
      );
      if (!presign.ok) return setError(presign.problem.detail ?? 'The upload could not start.');
      const put = await fetch(presign.data.uploadUrl, {
        method: 'PUT',
        headers: presign.data.headers,
        body: file,
      }).catch(() => null);
      if (!put?.ok) return setError('The upload failed. Check your connection and try again.');
      const confirmed = await sendJson<{ logoUrl: string }>(
        '/api/v1/settings/branding/logo',
        { uploadKey: presign.data.uploadKey },
        { method: 'PUT', organizationId },
      );
      if (!confirmed.ok) return setError(confirmed.problem.detail ?? 'The logo was not saved.');
      onChange(confirmed.data.logoUrl);
      toast('Logo updated. New quotes and invoices will use it.');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  async function remove() {
    const ok = await confirm({
      title: 'Remove the logo?',
      body: 'Documents already sent keep the logo they were issued with.',
      confirmLabel: 'Remove',
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    const result = await sendJson('/api/v1/settings/branding/logo', undefined, {
      method: 'DELETE',
      organizationId,
    });
    setBusy(false);
    if (!result.ok) return setError(result.problem.detail ?? 'The logo was not removed.');
    onChange(null);
    toast('Logo removed.');
  }

  return (
    <div className="flex flex-col gap-2">
      <span id="logo-label" className="text-label font-medium text-primary">
        Logo
      </span>
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex h-16 w-40 items-center justify-center rounded-md border border-dashed border-border-strong bg-surface-muted">
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- short-lived presigned URL
            <img src={logoUrl} alt="Current logo" className="max-h-14 max-w-36 object-contain" />
          ) : (
            <span className="text-caption text-secondary">No logo</span>
          )}
        </div>
        {!disabled ? (
          <div className="flex gap-2">
            <label
              className={`inline-flex h-10 cursor-pointer items-center rounded-md border border-border-strong px-4 font-medium hover:bg-surface-muted ${busy ? 'pointer-events-none opacity-60' : ''}`}
            >
              {busy ? 'Uploading…' : logoUrl ? 'Replace logo' : 'Upload logo'}
              <input
                ref={input}
                type="file"
                accept={ACCEPT}
                className="sr-only"
                aria-describedby="logo-hint"
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void upload(file);
                }}
              />
            </label>
            {logoUrl ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void remove()}
                className="h-10 rounded-md border border-border-strong px-4 font-medium text-danger hover:bg-surface-muted"
              >
                Remove
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      <p id="logo-hint" className="text-caption text-secondary">
        PNG, JPEG or WebP, up to 2 MB. Saved immediately.
      </p>
      {error ? (
        <p role="alert" className="text-caption font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** How the header and footer of a quote or invoice will look with the current values (ORG-004). */
export function DocumentPreview({
  settings,
  logoUrl,
  invoiceNumber,
}: {
  settings: Pick<
    BusinessSettings,
    | 'organization'
    | 'serviceAddress'
    | 'contactEmail'
    | 'contactPhone'
    | 'invoiceEmail'
    | 'invoicePhone'
    | 'taxRegistrationNumber'
    | 'documentFooter'
  >;
  logoUrl: string | null;
  invoiceNumber: string;
}) {
  const address = settings.serviceAddress;
  const contact = [
    settings.invoiceEmail ?? settings.contactEmail,
    settings.invoicePhone ?? settings.contactPhone,
  ].filter(Boolean);
  return (
    <figure
      aria-label="Document preview"
      data-testid="document-preview"
      className="self-start rounded-md border border-border bg-white p-6 text-[13px] text-[#14181f] shadow-sm"
    >
      <div className="flex items-start justify-between gap-6">
        <div className="flex flex-col gap-1">
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- short-lived presigned URL
            <img src={logoUrl} alt="" className="mb-2 max-h-12 max-w-40 object-contain" />
          ) : null}
          <strong className="text-[15px]">{settings.organization.displayName}</strong>
          {address?.line1 ? (
            <span>
              {[address.line1, address.line2, address.city, address.postalCode]
                .filter(Boolean)
                .join(', ')}
            </span>
          ) : null}
          {contact.length ? <span>{contact.join(' · ')}</span> : null}
          {settings.taxRegistrationNumber ? (
            <span>Tax no. {settings.taxRegistrationNumber}</span>
          ) : null}
        </div>
        <div className="text-right">
          <div className="text-[18px] font-semibold tracking-wide">INVOICE</div>
          <div data-testid="preview-number">{invoiceNumber}</div>
        </div>
      </div>
      <div className="my-5 h-16 rounded bg-[#eef0f3]" aria-hidden />
      <figcaption className="whitespace-pre-line border-t border-[#d9dde3] pt-3 text-[12px] text-[#4f5867]">
        {settings.documentFooter || 'Your document footer appears here.'}
      </figcaption>
    </figure>
  );
}
