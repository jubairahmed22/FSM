import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { loadPortfolio } from './load';
import { PortfolioGrid } from './portfolio-grid';

/** VIS-029: a business's public portfolio of published, consented showcases. */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<Metadata> {
  const page = await loadPortfolio((await params).token);
  if (!page) return { title: 'Not available', robots: { index: false, follow: false } };
  return {
    title: { absolute: `${page.headline || 'Our work'} · ${page.business.name}` },
    description: page.intro.slice(0, 160) || undefined,
    robots: page.indexable ? { index: true, follow: true } : { index: false, follow: false },
    referrer: 'strict-origin-when-cross-origin',
  };
}

export default async function PortfolioPublicPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const page = await loadPortfolio((await params).token);
  if (!page) notFound();
  return (
    <main id="main" className="flex min-h-dvh justify-center bg-background px-4 py-10">
      <div className="grid w-full max-w-5xl content-start gap-6">
        <header className="grid gap-3">
          <div className="flex items-center gap-3">
            {page.business.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL
              <img src={page.business.logoUrl} alt="" className="h-10 w-auto" />
            ) : null}
            <p className="text-title-sm font-semibold">{page.business.name}</p>
          </div>
          <h1 className="text-title-lg font-semibold">{page.headline || 'Our work'}</h1>
          {page.intro ? (
            <p className="max-w-prose whitespace-pre-line text-body">{page.intro}</p>
          ) : null}
        </header>
        <PortfolioGrid portfolio={page} />
        {page.business.email || page.business.phone ? (
          <footer className="border-t border-border pt-4 text-label text-secondary">
            Contact {page.business.name}:{' '}
            {[page.business.email, page.business.phone].filter(Boolean).join(' · ')}
          </footer>
        ) : null}
      </div>
    </main>
  );
}
