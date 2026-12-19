'use client';

import { useState, useSyncExternalStore, type FormEvent } from 'react';
import { Copy, ExternalLink } from 'lucide-react';
import type { Portfolio } from '@fsm/contracts';
import {
  PORTFOLIO_EMBED_ORIGINS_MAX,
  PORTFOLIO_HEADLINE_MAX,
  PORTFOLIO_INTRO_MAX,
} from '@fsm/domain';
import { useFeedback } from '@/components/feedback';
import { primaryButton, secondaryButton } from '@/components/ui';
import { fieldErrors, sendJson } from '@/lib/client-api';

const input =
  'h-10 rounded-md border border-border-strong bg-surface px-3 text-body font-normal disabled:opacity-60';
const area =
  'min-h-24 rounded-md border border-border-strong bg-surface px-3 py-2 text-body font-normal disabled:opacity-60';
const label = 'flex flex-col gap-1 text-label font-medium';
const noSubscription = () => () => {};
const section = 'grid gap-4 rounded-lg border border-border bg-surface p-4';

/**
 * VIS-029: portfolio settings. Publishers switch it on, word it, choose search-engine listing
 * and name the websites allowed to show the embedded gallery. Which showcases appear is chosen
 * on each showcase ("Show on the business portfolio").
 */
export function PortfolioSettings({
  organizationId,
  initial,
  canPublish,
}: {
  organizationId: string;
  initial: Portfolio;
  canPublish: boolean;
}) {
  const { toast, confirm } = useFeedback();
  const [p, setP] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [originError, setOriginError] = useState<string | null>(null);
  // The app's own address, known only in the browser; empty while rendering on the server.
  const origin = useSyncExternalStore(
    noSubscription,
    () => window.location.origin,
    () => '',
  );

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setOriginError(null);
    const r = await sendJson<Portfolio>(
      '/api/v1/portfolio',
      {
        enabled: f.get('enabled') === 'on',
        headline: String(f.get('headline') ?? ''),
        intro: String(f.get('intro') ?? ''),
        indexable: f.get('indexable') === 'on',
        embedOrigins: String(f.get('embedOrigins') ?? '')
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean),
        version: p.version,
      },
      { method: 'PUT', organizationId },
    );
    setBusy(false);
    if (r.ok) {
      setP(r.data);
      toast(
        r.data.enabled ? 'Portfolio saved. It is public.' : 'Portfolio saved. It is not public.',
        'success',
      );
      return;
    }
    const fields = fieldErrors(r.problem);
    const embed = Object.entries(fields).find(([k]) => k.startsWith('embedOrigins'))?.[1];
    if (embed) setOriginError(embed);
    toast(embed ?? r.problem.detail ?? 'That did not work. Try again.', 'error');
  }

  async function rotate() {
    const ok = await confirm({
      title: 'Replace the portfolio link?',
      body: 'The current link and every embedded gallery stop working. Update your website with the new embed code afterwards.',
      confirmLabel: 'Replace link',
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    const r = await sendJson<Portfolio>(
      '/api/v1/portfolio/rotate-link',
      { version: p.version },
      { organizationId },
    );
    setBusy(false);
    if (r.ok) {
      setP(r.data);
      toast('Link replaced. The old link no longer works.', 'success');
    } else toast(r.problem.detail ?? 'That did not work. Try again.', 'error');
  }

  const pageUrl = p.publicPath && origin ? `${origin}${p.publicPath}` : null;
  const embedCode =
    p.embedPath && origin
      ? `<iframe src="${origin}${p.embedPath}" title="Our work" loading="lazy" style="width:100%;min-height:640px;border:0"></iframe>`
      : null;
  const copy = (text: string, what: string) =>
    void navigator.clipboard
      ?.writeText(text)
      .then(() => toast(`${what} copied.`, 'success'))
      .catch(() => toast('Copying is blocked here. Select the text and copy it.', 'error'));

  return (
    <div className="grid max-w-3xl gap-6">
      <form onSubmit={save} className={section} aria-label="Portfolio settings">
        <p className="text-body" data-testid="portfolio-status">
          {p.enabled ? 'Public' : 'Not public'} ·{' '}
          {p.listedCount === 1
            ? '1 published showcase chosen'
            : `${p.listedCount} published showcases chosen`}
        </p>
        <label className="inline-flex items-start gap-2 text-label">
          <input
            type="checkbox"
            name="enabled"
            defaultChecked={p.enabled}
            disabled={!canPublish}
            className="mt-0.5 size-4"
          />
          <span>
            Switch on the public portfolio
            <span className="block text-caption text-secondary">
              It lists published showcases marked “Show on the business portfolio”, newest first.
              Street addresses are never shown.
            </span>
          </span>
        </label>
        <label className={label}>
          Headline
          <input
            name="headline"
            defaultValue={p.headline}
            maxLength={PORTFOLIO_HEADLINE_MAX}
            placeholder="Our recent work"
            disabled={!canPublish}
            className={input}
          />
        </label>
        <label className={label}>
          Introduction
          <textarea
            name="intro"
            defaultValue={p.intro}
            maxLength={PORTFOLIO_INTRO_MAX}
            disabled={!canPublish}
            className={area}
          />
        </label>
        <label className="inline-flex items-start gap-2 text-label">
          <input
            type="checkbox"
            name="indexable"
            defaultChecked={p.indexable}
            disabled={!canPublish}
            className="mt-0.5 size-4"
          />
          <span>
            Let search engines list the portfolio
            <span className="block text-caption text-secondary">
              Off: only people with the link or on your website find it.
            </span>
          </span>
        </label>
        <label className={label}>
          Websites that may show the gallery
          <textarea
            name="embedOrigins"
            defaultValue={p.embedOrigins.join('\n')}
            placeholder="https://www.example.com"
            disabled={!canPublish}
            aria-invalid={originError ? true : undefined}
            aria-describedby="embed-origins-help"
            className={`${area} font-mono`}
          />
          <span id="embed-origins-help" className="text-caption font-normal text-secondary">
            One address per line, like https://www.example.com, up to {PORTFOLIO_EMBED_ORIGINS_MAX}.
            Other websites cannot show it.
          </span>
          {originError ? (
            <span role="alert" className="text-caption font-normal text-danger">
              {originError}
            </span>
          ) : null}
        </label>
        {canPublish ? (
          <div>
            <button type="submit" className={primaryButton} disabled={busy}>
              Save portfolio
            </button>
          </div>
        ) : (
          <p className="text-caption text-secondary">
            Only people who can publish showcases can change the portfolio.
          </p>
        )}
      </form>

      {pageUrl && embedCode ? (
        <section className={section} aria-labelledby="portfolio-links">
          <h2 id="portfolio-links" className="text-title-sm font-semibold">
            Link and embed code
          </h2>
          {!p.enabled ? (
            <p className="text-caption text-secondary">
              These work once the portfolio is switched on.
            </p>
          ) : null}
          <div className="grid gap-1">
            <span className="text-label font-medium">Portfolio link</span>
            <div className="flex flex-wrap items-center gap-2">
              <code className="break-all text-caption" data-testid="portfolio-link">
                {pageUrl}
              </code>
              <button
                type="button"
                className={secondaryButton}
                onClick={() => copy(pageUrl, 'Link')}
              >
                <Copy className="size-4" aria-hidden /> Copy link
              </button>
              {p.enabled ? (
                <a href={pageUrl} target="_blank" rel="noreferrer" className={secondaryButton}>
                  <ExternalLink className="size-4" aria-hidden /> Open
                </a>
              ) : null}
            </div>
          </div>
          <div className="grid gap-1">
            <span className="text-label font-medium">Embed code for your website</span>
            <textarea
              readOnly
              value={embedCode}
              aria-label="Embed code"
              data-testid="portfolio-embed-code"
              className={`${area} font-mono text-caption`}
            />
            <div>
              <button
                type="button"
                className={secondaryButton}
                onClick={() => copy(embedCode, 'Embed code')}
              >
                <Copy className="size-4" aria-hidden /> Copy embed code
              </button>
            </div>
            <p className="text-caption text-secondary">
              The gallery shows only on the websites listed above.
            </p>
          </div>
          {canPublish ? (
            <div>
              <button type="button" className={secondaryButton} disabled={busy} onClick={rotate}>
                Replace link
              </button>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
