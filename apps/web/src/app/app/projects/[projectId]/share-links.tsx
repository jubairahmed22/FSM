'use client';

import { useCallback, useEffect, useState } from 'react';
import { Ban, Clock, Link2, LockKeyhole, Share2, Stamp } from 'lucide-react';
import type { Media, ShareLink, ShareLinkDetail } from '@fsm/contracts';
import { StatusBadge } from '@fsm/design-system';
import { useFeedback } from '@/components/feedback';
import { useDisplayFormat } from '@/components/display-format';
import { ShareDialog } from '@/components/share-dialog';
import { secondaryButton } from '@/components/ui';
import { getJson, sendJson } from '@/lib/client-api';
import { PhotoPicker } from './photo-picker';

export const ACCESS_LABELS: Record<ShareLinkDetail['access'][number]['outcome'], string> = {
  viewed: 'Viewed',
  downloaded: 'Downloaded the PDF',
  denied_expired: 'Refused: link expired',
  denied_revoked: 'Refused: link turned off',
  denied_passcode: 'Refused: wrong passcode',
  signed: 'Signed the report',
};

export function ShareStateBadge({ link }: { link: ShareLink }) {
  return link.state === 'active' ? (
    <StatusBadge tone="success" icon={<Link2 />}>
      Active
    </StatusBadge>
  ) : link.state === 'expired' ? (
    <StatusBadge tone="neutral" icon={<Clock />}>
      Expired
    </StatusBadge>
  ) : (
    <StatusBadge tone="neutral" icon={<Ban />}>
      Turned off
    </StatusBadge>
  );
}

/**
 * VIS-019: the project's customer links, their access history and photo sharing. Links of
 * report revisions are created from the report; galleries are created here.
 */
export function ShareLinks({
  organizationId,
  projectId,
  projectName,
  canShare,
}: {
  organizationId: string;
  projectId: string;
  projectName: string;
  canShare: boolean;
}) {
  const { toast, confirm } = useFeedback();
  const [links, setLinks] = useState<ShareLink[] | null>(null);
  const [picking, setPicking] = useState(false);
  const [photos, setPhotos] = useState<Media[] | null>(null);
  const [open, setOpen] = useState<ShareLinkDetail | null>(null);
  const url = `/api/v1/projects/${projectId}/share-links`;

  const load = useCallback(
    () =>
      getJson<{ data: ShareLink[] }>(url, organizationId).then((r) =>
        setLinks(r.ok ? r.data.data : []),
      ),
    [url, organizationId],
  );
  useEffect(() => {
    let live = true;
    void getJson<{ data: ShareLink[] }>(url, organizationId).then((r) => {
      if (live) setLinks(r.ok ? r.data.data : []);
    });
    return () => {
      live = false;
    };
  }, [url, organizationId]);

  const dates = useDisplayFormat();
  const fmt = (iso: string) => dates.dateTime(iso);

  async function toggleHistory(link: ShareLink) {
    if (open?.id === link.id) return setOpen(null);
    const r = await getJson<ShareLinkDetail>(`/api/v1/share-links/${link.id}`, organizationId);
    if (r.ok) setOpen(r.data);
    else toast(r.problem.detail ?? 'History unavailable.', 'error');
  }

  async function revoke(link: ShareLink) {
    const ok = await confirm({
      title: `Turn off “${link.title}”?`,
      body: 'Anyone with the link loses access at once. This cannot be undone.',
      confirmLabel: 'Turn off link',
      destructive: true,
    });
    if (!ok) return;
    const r = await sendJson<ShareLinkDetail>(`/api/v1/share-links/${link.id}/revoke`, undefined, {
      organizationId,
    });
    if (r.ok) {
      toast('Link turned off.');
      if (open?.id === link.id) setOpen(r.data);
      void load();
    } else toast(r.problem.detail ?? 'Not turned off.', 'error');
  }

  return (
    <section
      aria-labelledby="share-links-heading"
      className="rounded-lg border border-border bg-surface p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="share-links-heading" className="text-title-sm font-semibold">
          Customer links
        </h2>
        {canShare ? (
          <button type="button" className={secondaryButton} onClick={() => setPicking(true)}>
            <Share2 aria-hidden="true" className="size-4" />
            Share photos
          </button>
        ) : null}
      </div>
      {links === null ? (
        <p className="text-label text-secondary">Loading…</p>
      ) : links.length === 0 ? (
        <p className="text-body text-secondary">
          No links yet. Share chosen photos here, or share an approved report from the report.
        </p>
      ) : (
        <ul className="grid gap-3">
          {links.map((link) => (
            <li
              key={link.id}
              data-testid="share-link"
              className="grid gap-2 rounded-md border border-border p-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="grid gap-0.5">
                  <span className="flex flex-wrap items-center gap-2 font-medium">
                    {link.title}
                    <ShareStateBadge link={link} />
                    {link.hasPasscode ? (
                      <span className="inline-flex items-center gap-1 text-caption text-secondary">
                        <LockKeyhole aria-hidden="true" className="size-3.5" />
                        Passcode
                      </span>
                    ) : null}
                    {link.watermark ? (
                      <span
                        className="inline-flex items-center gap-1 text-caption text-secondary"
                        data-testid="share-watermark"
                      >
                        <Stamp aria-hidden="true" className="size-3.5" />
                        {link.watermark.removed > 0
                          ? 'With logo · copies deleted'
                          : link.watermark.pending > 0
                            ? `Logo copies: ${link.watermark.ready} of ${link.itemCount} made`
                            : link.watermark.failed > 0
                              ? `Logo copies: ${link.watermark.failed} could not be made`
                              : 'With logo'}
                      </span>
                    ) : null}
                  </span>
                  <span className="text-caption text-secondary">
                    {link.kind === 'report' && link.report
                      ? `Report “${link.report.title}”, revision ${link.report.revision}`
                      : `${link.itemCount} ${link.itemCount === 1 ? 'photo' : 'photos'}`}
                    {link.recipientEmail ? ` · sent to ${link.recipientEmail}` : ''}
                    {link.state === 'active' ? ` · expires ${fmt(link.expiresAt)}` : ''}
                  </span>
                  <span className="text-caption text-secondary" data-testid="share-link-access">
                    {link.accessCount === 0
                      ? 'Not opened yet'
                      : `Opened ${link.accessCount} ${link.accessCount === 1 ? 'time' : 'times'}, last ${fmt(link.lastAccessedAt!)}`}
                  </span>
                  {link.signatureIntent ? (
                    <span className="text-caption" data-testid="share-link-signature">
                      {link.signedBy
                        ? `Signed by ${link.signedBy.name}, ${fmt(link.signedBy.signedAt)}`
                        : 'Waiting for the customer’s signature'}
                    </span>
                  ) : null}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className={secondaryButton}
                    aria-expanded={open?.id === link.id}
                    onClick={() => void toggleHistory(link)}
                  >
                    History
                  </button>
                  {canShare && link.state === 'active' ? (
                    <button
                      type="button"
                      className={secondaryButton}
                      onClick={() => void revoke(link)}
                    >
                      Turn off
                    </button>
                  ) : null}
                </div>
              </div>
              {open?.id === link.id ? (
                open.access.length === 0 ? (
                  <p className="text-caption text-secondary">No visits yet.</p>
                ) : (
                  <ol className="grid gap-1 text-caption" data-testid="share-link-history">
                    {open.access.map((a, i) => (
                      <li key={i} className="flex justify-between gap-2">
                        <span>{ACCESS_LABELS[a.outcome]}</span>
                        <time dateTime={a.at} className="text-secondary">
                          {fmt(a.at)}
                        </time>
                      </li>
                    ))}
                  </ol>
                )
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {picking ? (
        <PhotoPicker
          organizationId={organizationId}
          projectId={projectId}
          title="Choose photos to share"
          confirmLabel="Next"
          onCancel={() => setPicking(false)}
          onPick={(chosen) => {
            setPicking(false);
            setPhotos(chosen);
          }}
        />
      ) : null}
      {photos ? (
        <ShareDialog
          organizationId={organizationId}
          projectId={projectId}
          target={{ kind: 'gallery', items: photos.map((p) => ({ mediaId: p.id })) }}
          defaultTitle={`Photos: ${projectName}`}
          onCancel={() => setPhotos(null)}
          onCreated={() => void load()}
        />
      ) : null}
    </section>
  );
}
