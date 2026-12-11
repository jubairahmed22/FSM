import { cookies } from 'next/headers';
import type { NextRequest } from 'next/server';
import type { Me } from '@fsm/contracts';
import { ACTIVE_ORG_COOKIE, API_INTERNAL_URL } from '@/lib/api';

const KINDS = new Set(['visits', 'jobs', 'quotes', 'invoices', 'requests']);

/**
 * Download target for report CSVs (REP-002). A plain link cannot send X-Organization-Id, so this
 * adds it and streams the API's response; the API checks permissions and audits the export.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  if (!KINDS.has(kind)) return new Response('Unknown report.', { status: 404 });
  const jar = await cookies();
  const cookie = jar.toString();
  const meRes = await fetch(`${API_INTERNAL_URL}/api/v1/me`, {
    headers: { cookie },
    cache: 'no-store',
  });
  if (!meRes.ok) return new Response('Sign in to export reports.', { status: 401 });
  const me = (await meRes.json()) as Me;
  const remembered = jar.get(ACTIVE_ORG_COOKIE)?.value;
  const organizationId =
    me.memberships.find((m) => m.organizationId === remembered)?.organizationId ??
    me.memberships[0]?.organizationId;
  if (!organizationId) return new Response('No workspace.', { status: 404 });

  const res = await fetch(
    `${API_INTERNAL_URL}/api/v1/insights/${kind}/export?${request.nextUrl.searchParams}`,
    { headers: { cookie, 'x-organization-id': organizationId }, cache: 'no-store' },
  );
  if (!res.ok) {
    const problem = (await res.json().catch(() => null)) as { detail?: string } | null;
    return new Response(problem?.detail ?? 'The export failed. Try again.', {
      status: res.status,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }
  const headers = new Headers({ 'cache-control': 'no-store' });
  for (const name of ['content-type', 'content-disposition']) {
    const value = res.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(res.body, { status: res.status, headers });
}
