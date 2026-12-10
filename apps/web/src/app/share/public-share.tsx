'use client';

import { useEffect, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { LockKeyhole } from 'lucide-react';
import type { PublicShare, ReportContent } from '@fsm/contracts';
import { REPORT_TEMPLATE_LABELS } from '@fsm/domain';
import { PdfDownload } from '@/components/pdf-download';
import { primaryButton } from '@/components/ui';
import { sendJson } from '@/lib/client-api';
import { MarkupLayer } from '../app/projects/[projectId]/markup';

type Photo = NonNullable<PublicShare['gallery']>['items'][number]['photo'];
type State =
  | { kind: 'loading' }
  | { kind: 'missing' | 'expired' | 'revoked' | 'limited' | 'error' }
  | { kind: 'passcode'; wrong: boolean; attempt: number }
  | { kind: 'ready'; share: PublicShare; passcode: string | null };

const subscribe = (onChange: () => void) => {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
};
const readToken = () => decodeURIComponent(window.location.hash.slice(1));
/** The server never sees the fragment; null until the browser reads it. */
const serverToken = () => null;

export function PublicShareView() {
  const token = useSyncExternalStore(subscribe, readToken, serverToken);
  const [state, setState] = useState<State>({ kind: 'loading' });

  async function open(passcode: string | null) {
    if (!token) return;
    const r = await sendJson<PublicShare>('/api/v1/public/shares/view', { token, passcode });
    if (r.ok) return setState({ kind: 'ready', share: r.data, passcode });
    const code = r.problem.code;
    if (code === 'passcode_required' || code === 'passcode_incorrect') {
      return setState((s) => ({
        kind: 'passcode',
        wrong: code === 'passcode_incorrect',
        attempt: (s.kind === 'passcode' ? s.attempt : 0) + 1,
      }));
    }
    if (code === 'link_expired') return setState({ kind: 'expired' });
    if (code === 'link_revoked') return setState({ kind: 'revoked' });
    if (r.status === 429) return setState({ kind: 'limited' });
    setState({ kind: r.status === 404 || r.status === 422 ? 'missing' : 'error' });
  }

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    void sendJson<PublicShare>('/api/v1/public/shares/view', { token, passcode: null }).then(
      (r) => {
        if (cancelled) return;
        if (r.ok) return setState({ kind: 'ready', share: r.data, passcode: null });
        const code = r.problem.code;
        if (code === 'passcode_required') {
          return setState({ kind: 'passcode', wrong: false, attempt: 0 });
        }
        if (code === 'link_expired') return setState({ kind: 'expired' });
        if (code === 'link_revoked') return setState({ kind: 'revoked' });
        if (r.status === 429) return setState({ kind: 'limited' });
        setState({ kind: r.status === 404 || r.status === 422 ? 'missing' : 'error' });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [token]);

  if (token === '' || state.kind === 'missing') {
    return (
      <Notice title="This link is not available">
        Ask the business that sent it for a new one.
      </Notice>
    );
  }
  if (token === null || state.kind === 'loading') {
    return (
      <p role="status" className="text-body text-secondary">
        Loading…
      </p>
    );
  }
  if (state.kind === 'expired') {
    return (
      <Notice title="This link has expired">
        Shared links stop working after a while. Ask the business that sent it for a new one.
      </Notice>
    );
  }
  if (state.kind === 'revoked') {
    return (
      <Notice title="This link was turned off">
        The business turned this link off. Ask them for a new one if you still need it.
      </Notice>
    );
  }
  if (state.kind === 'limited') {
    return (
      <Notice title="Too many attempts">
        For security, this link is paused for a few minutes. Try again later.
      </Notice>
    );
  }
  if (state.kind === 'error') {
    return <Notice title="Something went wrong">Reload the page to try again.</Notice>;
  }
  if (state.kind === 'passcode') {
    return (
      <PasscodeForm key={state.attempt} wrong={state.wrong} onSubmit={(code) => void open(code)} />
    );
  }

  if (state.kind !== 'ready') return null;
  const { share, passcode } = state;
  return (
    <article className="grid gap-6" data-testid="public-share">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid gap-1">
          {share.business.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- short-lived presigned URL
            <img src={share.business.logoUrl} alt="" className="mb-2 h-12 w-auto self-start" />
          ) : null}
          <p className="text-label text-secondary">
            Shared by <span className="font-medium text-primary">{share.business.name}</span>
          </p>
          <h1 className="text-title font-semibold">{share.title}</h1>
          <p className="text-caption text-secondary">
            {[share.business.email, share.business.phone].filter(Boolean).join(' · ')}
          </p>
        </div>
        {share.kind === 'report' && token ? (
          <PdfDownload path="/api/v1/public/shares/pdf" token={token} extra={{ passcode }} />
        ) : null}
      </header>
      {share.report ? <ReportBody report={share.report} /> : null}
      {share.gallery ? (
        <ol className="grid gap-6 sm:grid-cols-2">
          {share.gallery.items.map((item, i) => (
            <li
              key={item.photo.mediaId}
              className="grid content-start gap-2"
              data-testid="shared-photo"
            >
              <SharedPhoto
                photo={item.photo}
                alt={item.caption || `Photo ${i + 1}`}
                locale={share.gallery!.locale}
                timezone={share.gallery!.timezone}
              />
              {item.caption ? <p className="text-body">{item.caption}</p> : null}
            </li>
          ))}
        </ol>
      ) : null}
      <p className="text-caption text-secondary">
        This link works until{' '}
        {new Intl.DateTimeFormat(share.report?.locale ?? share.gallery?.locale, {
          dateStyle: 'long',
        }).format(new Date(share.expiresAt))}
        . Keep it private: anyone with it can see this page.
      </p>
    </article>
  );
}

function ReportBody({ report: r }: { report: ReportContent }) {
  const date = new Intl.DateTimeFormat(r.locale, { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(`${r.generatedOn}T00:00:00Z`),
  );
  return (
    <div className="grid gap-6 rounded-lg border border-border bg-surface p-6">
      <dl className="grid gap-x-4 gap-y-1 text-label sm:grid-cols-[9rem_1fr]">
        <dt className="text-secondary">Report</dt>
        <dd>
          {REPORT_TEMPLATE_LABELS[r.template]} · revision {r.revision} · {date}
        </dd>
        <dt className="text-secondary">Prepared for</dt>
        <dd>
          {r.customer.name}
          {r.customer.location ? `, ${r.customer.location}` : ''}
        </dd>
        {r.job ? (
          <>
            <dt className="text-secondary">Job</dt>
            <dd>
              {r.job.number} · {r.job.title}
            </dd>
          </>
        ) : null}
        <dt className="text-secondary">Prepared by</dt>
        <dd>{r.preparedBy}</dd>
      </dl>
      {r.summary ? <p className="whitespace-pre-line text-body">{r.summary}</p> : null}
      <ol className="grid gap-8">
        {r.items.map((item, i) => (
          <li key={i} className="grid gap-2" data-testid="shared-report-item">
            {item.kind === 'photo' ? (
              <SharedPhoto
                photo={item.photo}
                alt={item.caption || `Photo ${i + 1}`}
                locale={r.locale}
                timezone={r.timezone}
              />
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {(
                  [
                    ['Before', item.before],
                    ['After', item.after],
                  ] as const
                ).map(([label, photo]) => (
                  <figure key={label} className="grid content-start gap-1">
                    <figcaption className="text-label font-semibold">{label}</figcaption>
                    <SharedPhoto
                      photo={photo}
                      alt={`${label}${item.caption ? `: ${item.caption}` : ''}`}
                      locale={r.locale}
                      timezone={r.timezone}
                    />
                  </figure>
                ))}
              </div>
            )}
            {item.caption ? <p className="text-body">{item.caption}</p> : null}
          </li>
        ))}
      </ol>
    </div>
  );
}

function SharedPhoto({
  photo,
  alt,
  locale,
  timezone,
}: {
  photo: Photo;
  alt: string;
  locale: string;
  timezone: string;
}) {
  const aspect = photo.width && photo.height ? photo.width / photo.height : 4 / 3;
  return (
    <div className="grid gap-1">
      <div
        className="relative w-full overflow-hidden rounded-md bg-surface-muted"
        style={{ aspectRatio: aspect }}
      >
        {photo.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- short-lived presigned URL
          <img src={photo.imageUrl} alt={alt} className="size-full object-contain" />
        ) : null}
        {photo.annotations.length > 0 ? (
          <MarkupLayer objects={photo.annotations} aspect={aspect} />
        ) : null}
      </div>
      {photo.capturedAt ? (
        <span className="text-caption text-secondary">
          Taken{' '}
          {new Intl.DateTimeFormat(locale, {
            dateStyle: 'medium',
            timeStyle: 'short',
            timeZone: timezone,
          }).format(new Date(photo.capturedAt))}
        </span>
      ) : null}
    </div>
  );
}

function PasscodeForm({ wrong, onSubmit }: { wrong: boolean; onSubmit: (code: string) => void }) {
  const [busy, setBusy] = useState(false);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get('passcode') ?? '');
    if (!code) return;
    setBusy(true);
    onSubmit(code);
  }
  return (
    <form
      onSubmit={submit}
      className="mx-auto grid max-w-sm gap-3 rounded-lg border border-border bg-surface p-6"
    >
      <h1 className="flex items-center gap-2 text-title-sm font-semibold">
        <LockKeyhole aria-hidden="true" className="size-5" />
        Enter the passcode
      </h1>
      <p className="text-body text-secondary">
        The business protected this link with a passcode. They will have given it to you separately.
      </p>
      <label htmlFor="passcode" className="text-label font-medium">
        Passcode
      </label>
      <input
        id="passcode"
        name="passcode"
        type="password"
        autoComplete="off"
        autoFocus
        required
        aria-invalid={wrong || undefined}
        aria-describedby={wrong ? 'passcode-error' : undefined}
        className="h-10 rounded-md border border-border-strong bg-surface px-3 text-body"
      />
      {wrong ? (
        <p id="passcode-error" role="alert" className="text-label text-danger">
          That passcode is not right. Check it and try again.
        </p>
      ) : null}
      <button type="submit" className={primaryButton} disabled={busy}>
        {busy ? 'Opening…' : 'Open'}
      </button>
    </form>
  );
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div role="status" className="mx-auto max-w-lg rounded-lg border border-border bg-surface p-6">
      <h1 className="mb-1 text-title-sm font-semibold">{title}</h1>
      <p className="text-body text-secondary">{children}</p>
    </div>
  );
}
