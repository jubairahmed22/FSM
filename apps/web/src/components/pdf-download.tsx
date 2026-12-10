'use client';

import { useState } from 'react';
import { secondaryButton } from '@/components/ui';

/**
 * QUO-003: downloads a quote PDF. Staff requests carry the organization header and the customer
 * request carries the link token in its body, so a plain link cannot be used for either.
 */
export function PdfDownload({
  path,
  organizationId,
  token,
  label = 'Download PDF',
  extra,
}: {
  path: string;
  organizationId?: string;
  token?: string;
  label?: string;
  /** More body fields sent with the token, such as a share-link passcode. */
  extra?: Record<string, unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function download() {
    setBusy(true);
    setFailed(false);
    try {
      const res = await fetch(path, {
        method: token ? 'POST' : 'GET',
        headers: {
          ...(token ? { 'content-type': 'application/json' } : {}),
          ...(organizationId ? { 'x-organization-id': organizationId } : {}),
        },
        body: token ? JSON.stringify({ token, ...extra }) : undefined,
      });
      if (!res.ok) throw new Error(String(res.status));
      const name =
        /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ??
        'document.pdf';
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button type="button" className={secondaryButton} onClick={download} disabled={busy}>
        {busy ? 'Preparing PDF…' : label}
      </button>
      {failed ? (
        <span role="alert" className="text-label text-danger">
          The PDF could not be downloaded. Try again.
        </span>
      ) : null}
    </span>
  );
}
