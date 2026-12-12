import { NextResponse, type NextRequest } from 'next/server';
import type { PortalSession } from '@fsm/contracts';
import { PORTAL_COOKIE, portalApi, portalCookieOptions } from '@/lib/portal';

/**
 * CUS-005: turns a sign-in link into a session. Reached by pressing "Continue" on the verify
 * page (a POST), so mail scanners that open links do not use up the single-use token.
 */
export async function POST(request: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  const form = await request.formData().catch(() => null);
  const token = String(form?.get('token') ?? '');
  const base = new URL(`/portal/account/${encodeURIComponent(slug)}`, request.url);
  const result =
    token.length >= 16 && token.length <= 100
      ? await portalApi<PortalSession>('/sessions', {
          body: { token },
          forwardedFor: request.headers.get('x-forwarded-for'),
        })
      : { status: 404, body: null };
  if (!result.body || result.body.organizationSlug !== slug) {
    base.searchParams.set('error', result.status === 429 ? 'rate_limited' : 'link');
    return NextResponse.redirect(base, 303);
  }
  const response = NextResponse.redirect(base, 303);
  response.cookies.set(PORTAL_COOKIE, result.body.session, {
    ...portalCookieOptions,
    expires: new Date(result.body.expiresAt),
  });
  return response;
}
