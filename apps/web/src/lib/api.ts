import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { CurrentOrganization, Me } from '@fsm/contracts';

/** Base URL the Next.js server uses to reach the API (never exposed to the browser). */
export const API_INTERNAL_URL = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';
export const ACTIVE_ORG_COOKIE = 'fsm_org';

export type Readiness = { state: 'ready' } | { state: 'not_ready' } | { state: 'unreachable' };

/** Live readiness from GET /api/v1/health/ready; never cached, short timeout. */
export async function getApiReadiness(): Promise<Readiness> {
  try {
    const res = await fetch(`${API_INTERNAL_URL}/api/v1/health/ready`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(2000),
    });
    return res.ok ? { state: 'ready' } : { state: 'not_ready' };
  } catch {
    return { state: 'unreachable' };
  }
}

/** Server-side API call on behalf of the signed-in user (forwards their session cookie). */
export async function apiGet<T>(
  path: string,
  organizationId?: string,
): Promise<{ status: number; body: T | null }> {
  const jar = await cookies();
  const res = await fetch(`${API_INTERNAL_URL}/api/v1${path}`, {
    cache: 'no-store',
    headers: {
      cookie: jar.toString(),
      ...(organizationId ? { 'x-organization-id': organizationId } : {}),
    },
  });
  return { status: res.status, body: res.ok ? ((await res.json()) as T) : null };
}

/** The signed-in user, or a redirect to sign-in. */
export async function requireMe(next: string): Promise<Me> {
  const { status, body } = await apiGet<Me>('/me');
  if (status === 401 || !body) redirect(`/sign-in?next=${encodeURIComponent(next)}`);
  return body;
}

/**
 * The organization the user is working in: the remembered choice if they still belong to it,
 * otherwise their first organization. The API re-verifies membership on every call.
 */
export async function requireActiveOrganization(me: Me): Promise<CurrentOrganization> {
  if (me.memberships.length === 0) redirect('/onboarding');
  const remembered = (await cookies()).get(ACTIVE_ORG_COOKIE)?.value;
  const membership =
    me.memberships.find((m) => m.organizationId === remembered) ?? me.memberships[0]!;
  const { body } = await apiGet<CurrentOrganization>(
    '/organizations/current',
    membership.organizationId,
  );
  if (!body) redirect('/onboarding');
  return body;
}
