import { cookies } from 'next/headers';
import type { NextRequest } from 'next/server';
import type { Me } from '@fsm/contracts';
import { ACTIVE_ORG_COOKIE, API_INTERNAL_URL } from '@/lib/api';

/**
 * Download link target for the customer CSV export. A plain link cannot send the
 * X-Organization-Id header, so this handler adds it and streams the API's response. The API
 * checks permissions and audits the export.
 */
export async function GET(request: NextRequest) {
  const jar = await cookies();
  const cookie = jar.toString();
  const meRes = await fetch(`${API_INTERNAL_URL}/api/v1/me`, {
    headers: { cookie },
    cache: 'no-store',
  });
  if (!meRes.ok) return new Response('Sign in to export customers.', { status: 401 });
  const me = (await meRes.json()) as Me;
  const remembered = jar.get(ACTIVE_ORG_COOKIE)?.value;
  const organizationId =
    me.memberships.find((m) => m.organizationId === remembered)?.organizationId ??
    me.memberships[0]?.organizationId;
  if (!organizationId) return new Response('No workspace.', { status: 404 });

  const res = await fetch(
    `${API_INTERNAL_URL}/api/v1/customers/export?${request.nextUrl.searchParams}`,
    {
      headers: { cookie, 'x-organization-id': organizationId },
      cache: 'no-store',
    },
  );
  const headers = new Headers({ 'cache-control': 'no-store' });
  for (const name of ['content-type', 'content-disposition']) {
    const value = res.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(res.body, { status: res.status, headers });
}
