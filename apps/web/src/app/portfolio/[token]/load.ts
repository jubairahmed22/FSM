import { cache } from 'react';
import type { PublicPortfolio } from '@fsm/contracts';
import { API_INTERNAL_URL } from '@/lib/api';

/** VIS-029: a switched-on portfolio, or null. Shared by the page, the embed and the proxy. */
export const loadPortfolio = cache(async (token: string): Promise<PublicPortfolio | null> => {
  if (!/^[\w-]{10,100}$/.test(token)) return null;
  const res = await fetch(`${API_INTERNAL_URL}/api/v1/public/portfolios/view`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token }),
    cache: 'no-store',
  });
  return res.ok ? ((await res.json()) as PublicPortfolio) : null;
});
