import type { PublicPortfolio } from '@fsm/contracts';

/**
 * VIS-029: the cards of a portfolio. In the embed every link opens a new tab, because the
 * showcase pages themselves refuse to be framed.
 */
export function PortfolioGrid({
  portfolio,
  embedded = false,
}: {
  portfolio: PublicPortfolio;
  embedded?: boolean;
}) {
  if (portfolio.showcases.length === 0) {
    return <p className="text-body text-secondary">New work will appear here soon.</p>;
  }
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {portfolio.showcases.map((s) => (
        <li key={s.path} data-testid="portfolio-card">
          <a
            href={s.path}
            {...(embedded ? { target: '_blank', rel: 'noopener' } : {})}
            className="group grid gap-2 rounded-lg border border-border bg-surface p-2 focus-visible:outline-2 focus-visible:outline-brand"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL */}
            <img
              src={s.cover.url}
              alt=""
              width={s.cover.width ?? undefined}
              height={s.cover.height ?? undefined}
              loading="lazy"
              className="aspect-[4/3] w-full rounded-md object-cover"
            />
            <span className="px-1 text-body font-semibold group-hover:underline">{s.title}</span>
            <span className="px-1 pb-1 text-caption text-secondary">
              {[
                s.serviceCategory,
                s.place,
                s.photoCount === 1 ? '1 photo' : `${s.photoCount} photos`,
              ]
                .filter(Boolean)
                .join(' · ')}
              {embedded ? <span className="sr-only"> (opens in a new tab)</span> : null}
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}
