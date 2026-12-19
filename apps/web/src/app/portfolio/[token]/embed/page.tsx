import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { loadPortfolio } from '../load';
import { PortfolioGrid } from '../portfolio-grid';

/**
 * VIS-029: the portfolio as a gallery for the business's own website. Only the sites the
 * business listed may frame it (`src/proxy.ts` sets `frame-ancestors`); it is never indexed.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<Metadata> {
  const page = await loadPortfolio((await params).token);
  return {
    title: { absolute: page ? `${page.business.name}: our work` : 'Not available' },
    robots: { index: false, follow: false },
    referrer: 'strict-origin-when-cross-origin',
  };
}

export default async function PortfolioEmbedPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const page = await loadPortfolio((await params).token);
  if (!page) notFound();
  return (
    <main id="main" className="p-3">
      <PortfolioGrid portfolio={page} embedded />
    </main>
  );
}
