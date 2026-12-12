'use client';

import { useEffect, useState } from 'react';
import { QrCode } from 'lucide-react';
import QRCode from 'qrcode';
import type { ProjectQrState } from '@fsm/contracts';
import { useDisplayFormat } from '@/components/display-format';
import { useFeedback } from '@/components/feedback';
import { PdfDownload } from '@/components/pdf-download';
import { secondaryButton } from '@/components/ui';
import { getJson, sendJson } from '@/lib/client-api';

/**
 * VIS-026: the project's QR code for a site board, van or binder. Scanning opens the project for
 * signed-in members who can see it; replacing or turning the code off stops old labels working.
 */
export function QrCodePanel({
  organizationId,
  projectId,
  canManage,
}: {
  organizationId: string;
  projectId: string;
  /** project.manage on a project that is not archived. */
  canManage: boolean;
}) {
  const { toast, confirm } = useFeedback();
  const format = useDisplayFormat();
  const [state, setState] = useState<ProjectQrState | null>(null);
  const [image, setImage] = useState<{ for: string; src: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const url = `/api/v1/projects/${projectId}/qr-code`;

  useEffect(() => {
    let live = true;
    void getJson<ProjectQrState>(url, organizationId).then((r) => {
      if (live && r.ok) setState(r.data);
    });
    return () => {
      live = false;
    };
  }, [url, organizationId]);

  // Drawn in the browser from the code's URL; the label PDF draws the same URL server-side.
  const target = state?.qrCode?.url ?? null;
  useEffect(() => {
    if (!target) return;
    let live = true;
    void QRCode.toString(target, { type: 'svg', errorCorrectionLevel: 'M', margin: 4 }).then(
      (svg) => {
        if (live) {
          setImage({
            for: target,
            src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
          });
        }
      },
    );
    return () => {
      live = false;
    };
  }, [target]);
  const imageSrc = image && image.for === target ? image.src : null;

  async function make(replace: boolean) {
    if (
      replace &&
      !(await confirm({
        title: 'Replace the QR code?',
        body: 'Printed labels with the current code will stop opening this project.',
        confirmLabel: 'Replace code',
      }))
    ) {
      return;
    }
    setBusy(true);
    const r = await sendJson<ProjectQrState>(url, undefined, { organizationId });
    setBusy(false);
    if (r.ok) {
      setState(r.data);
      toast(replace ? 'QR code replaced.' : 'QR code made.');
    } else toast(r.problem.detail ?? 'The QR code was not made.', 'error');
  }

  async function turnOff() {
    if (
      !(await confirm({
        title: 'Turn the QR code off?',
        body: 'Printed labels will stop opening this project. You can make a new code later.',
        confirmLabel: 'Turn off',
        destructive: true,
      }))
    ) {
      return;
    }
    setBusy(true);
    const r = await sendJson<ProjectQrState>(url, undefined, { method: 'DELETE', organizationId });
    setBusy(false);
    if (r.ok) {
      setState(r.data);
      toast('QR code turned off.');
    } else toast(r.problem.detail ?? 'The QR code was not turned off.', 'error');
  }

  const code = state?.qrCode ?? null;
  return (
    <section
      aria-labelledby="qr-heading"
      className="rounded-lg border border-border bg-surface p-4"
    >
      <h2 id="qr-heading" className="mb-3 text-title-sm font-semibold">
        QR code
      </h2>
      {state === null ? (
        <p className="text-label text-secondary">Loading…</p>
      ) : code ? (
        <div className="grid gap-3">
          {imageSrc ? (
            // eslint-disable-next-line @next/next/no-img-element -- a generated data URL
            <img
              src={imageSrc}
              alt="QR code that opens this project"
              data-testid="qr-image"
              className="mx-auto size-40 rounded-md bg-white"
            />
          ) : null}
          <p className="text-caption text-secondary">
            Made {format.dateTime(code.createdAt)}
            {code.createdBy ? ` by ${code.createdBy.name}` : ''}. Team members who scan it must sign
            in, and see the project only if they already have access.
          </p>
          <p className="break-all text-caption text-secondary" data-testid="qr-url">
            {code.url}
          </p>
          <div className="flex flex-wrap gap-2">
            <PdfDownload
              path={`${url}/label`}
              organizationId={organizationId}
              label="Download label PDF"
            />
            {canManage ? (
              <>
                <button
                  type="button"
                  className={secondaryButton}
                  disabled={busy}
                  onClick={() => void make(true)}
                >
                  Replace code
                </button>
                <button
                  type="button"
                  className={secondaryButton}
                  disabled={busy}
                  onClick={() => void turnOff()}
                >
                  Turn off
                </button>
              </>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="grid gap-3">
          <p className="text-body text-secondary">
            No QR code yet. Print one for the site, van or job binder so the crew can open this
            project by scanning it.
          </p>
          {canManage ? (
            <button
              type="button"
              className={secondaryButton}
              disabled={busy}
              onClick={() => void make(false)}
            >
              <QrCode aria-hidden="true" className="size-4" />
              Make QR code
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}
