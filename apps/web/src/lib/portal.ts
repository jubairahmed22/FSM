import 'server-only';
import { API_INTERNAL_URL } from './api';

/**
 * CUS-005: the customer portal session lives in an http-only cookie limited to /portal, so
 * the office app and scripts on the page never see it. It is sent to the API in the body.
 */
export const PORTAL_COOKIE = 'fsm_portal_session';

/** A public portal call from the Next.js server, passing on the visitor's address for rate limits. */
export async function portalApi<T>(
  path: string,
  init: { body?: unknown; forwardedFor?: string | null } = {},
): Promise<{ status: number; body: T | null }> {
  const res = await fetch(`${API_INTERNAL_URL}/api/v1/public/portal${path}`, {
    method: init.body === undefined ? 'GET' : 'POST',
    cache: 'no-store',
    headers: {
      ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(init.forwardedFor ? { 'x-forwarded-for': init.forwardedFor } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const body = res.status === 204 ? null : await res.json().catch(() => null);
  return { status: res.status, body: res.ok ? (body as T) : null };
}

export const portalCookieOptions = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
  path: '/portal',
};
