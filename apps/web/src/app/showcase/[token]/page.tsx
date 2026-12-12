import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import type { PublicShowcase } from '@fsm/contracts';
import { API_INTERNAL_URL } from '@/lib/api';

/** VIS-029: a published showcase. Answers only while the business keeps it published. */
const load = cache(async (token: string): Promise<PublicShowcase | null> => {
  if (!/^[\w-]{10,100}$/.test(token)) return null;
  const res = await fetch(`${API_INTERNAL_URL}/api/v1/public/showcases/view`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token }),
    cache: 'no-store',
  });
  return res.ok ? ((await res.json()) as PublicShowcase) : null;
});

export async function generateMetadata({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<Metadata> {
  const page = await load((await params).token);
  if (!page) return { title: 'Not available', robots: { index: false, follow: false } };
  return {
    title: `${page.title} · ${page.business.name}`,
    description: page.description.slice(0, 160) || undefined,
    // Listed by search engines only when the business chose to (C.5.9).
    robots: page.indexable ? { index: true, follow: true } : { index: false, follow: false },
    referrer: 'strict-origin-when-cross-origin',
  };
}

export default async function ShowcasePublicPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const page = await load((await params).token);
  if (!page) notFound();
  const published = new Intl.DateTimeFormat('en', { dateStyle: 'long' }).format(
    new Date(page.publishedAt),
  );
  return (
    <main id="main" className="flex min-h-dvh justify-center bg-background px-4 py-10">
      <article className="grid w-full max-w-4xl content-start gap-6">
        <header className="grid gap-3">
          <div className="flex items-center gap-3">
            {page.business.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL
              <img src={page.business.logoUrl} alt="" className="h-10 w-auto" />
            ) : null}
            <p className="text-title-sm font-semibold">{page.business.name}</p>
          </div>
          <h1 className="text-title-lg font-semibold">{page.title}</h1>
          <p className="text-label text-secondary">
            {[page.serviceCategory, page.place, `Published ${published}`]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {page.description ? (
            <p className="max-w-prose whitespace-pre-line text-body">{page.description}</p>
          ) : null}
        </header>
        <ol className="grid gap-6">
          {page.items.map((item, index) => (
            <li key={index} className="grid gap-2" data-testid="showcase-public-item">
              {item.pairedImage ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  <figure className="grid gap-1">
                    {/* eslint-disable-next-line @next/next/no-img-element -- signed URL */}
                    <img
                      src={item.image.url}
                      alt={item.caption ? `Before: ${item.caption}` : 'Before'}
                      width={item.image.width ?? undefined}
                      height={item.image.height ?? undefined}
                      className="h-auto w-full rounded-md"
                    />
                    <figcaption className="text-label font-medium">Before</figcaption>
                  </figure>
                  <figure className="grid gap-1">
                    {/* eslint-disable-next-line @next/next/no-img-element -- signed URL */}
                    <img
                      src={item.pairedImage.url}
                      alt={item.caption ? `After: ${item.caption}` : 'After'}
                      width={item.pairedImage.width ?? undefined}
                      height={item.pairedImage.height ?? undefined}
                      className="h-auto w-full rounded-md"
                    />
                    <figcaption className="text-label font-medium">After</figcaption>
                  </figure>
                </div>
              ) : (
                // eslint-disable-next-line @next/next/no-img-element -- signed URL
                <img
                  src={item.image.url}
                  alt={item.caption || `Photo ${index + 1}`}
                  width={item.image.width ?? undefined}
                  height={item.image.height ?? undefined}
                  className="h-auto w-full rounded-md"
                />
              )}
              {item.caption ? <p className="text-body">{item.caption}</p> : null}
            </li>
          ))}
        </ol>
        {page.business.email || page.business.phone ? (
          <footer className="border-t border-border pt-4 text-label text-secondary">
            Contact {page.business.name}:{' '}
            {[page.business.email, page.business.phone].filter(Boolean).join(' · ')}
          </footer>
        ) : null}
      </article>
    </main>
  );
}
