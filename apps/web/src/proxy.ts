import { NextResponse, type NextRequest } from 'next/server';
import { normalizeEmbedOrigin } from '@fsm/domain';
import { loadPortfolio } from './app/portfolio/[token]/load';

/**
 * VIS-029: the embeddable portfolio gallery may be framed only by the websites its business
 * listed. Every other page is never framed (next.config.ts); this path is left out of that rule
 * and gets its `frame-ancestors` here, per portfolio. Anything unexpected falls back to 'none'.
 */
export async function proxy(request: NextRequest) {
  const token = request.nextUrl.pathname.split('/')[2] ?? '';
  let ancestors = "'none'";
  try {
    const portfolio = await loadPortfolio(token);
    // Re-checked here because the value goes straight into a security header.
    const origins = (portfolio?.embedOrigins ?? [])
      .map((o) => normalizeEmbedOrigin(o))
      .filter((o): o is string => o !== null);
    if (origins.length) ancestors = origins.join(' ');
  } catch {
    // The page itself will show "not available"; it is simply not framable.
  }
  const response = NextResponse.next();
  response.headers.set(
    'Content-Security-Policy',
    `object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors ${ancestors}`,
  );
  return response;
}

export const config = { matcher: '/portfolio/:token/embed' };
