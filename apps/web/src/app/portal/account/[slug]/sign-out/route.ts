import { NextResponse, type NextRequest } from 'next/server';
import { PORTAL_COOKIE, portalApi, portalCookieOptions } from '@/lib/portal';

/** CUS-005: ends the portal session on the server and removes the cookie. */
export async function POST(request: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  const session = request.cookies.get(PORTAL_COOKIE)?.value;
  if (session) await portalApi('/sign-out', { body: { session } }).catch(() => null);
  const target = new URL(`/portal/account/${encodeURIComponent(slug)}`, request.url);
  target.searchParams.set('signed-out', '1');
  const response = NextResponse.redirect(target, 303);
  response.cookies.set(PORTAL_COOKIE, '', { ...portalCookieOptions, maxAge: 0 });
  return response;
}
