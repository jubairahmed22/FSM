'use client';

import type { Problem } from '@fsm/contracts';

export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; problem: Partial<Problem> & { message?: string } };

/** JSON request to this origin (/api/* is proxied to the API). Never throws on HTTP errors. */
export async function sendJson<T>(
  path: string,
  body: unknown,
  init: { method?: string; organizationId?: string } = {},
): Promise<ApiResult<T>> {
  try {
    const res = await fetch(path, {
      method: init.method ?? 'POST',
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(init.organizationId ? { 'x-organization-id': init.organizationId } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = res.status === 204 ? null : await res.json().catch(() => null);
    return res.ok
      ? { ok: true, data: data as T }
      : { ok: false, status: res.status, problem: data ?? {} };
  } catch {
    return {
      ok: false,
      status: 0,
      problem: { detail: 'Network error. Check your connection and try again.' },
    };
  }
}

/** GET from this origin with the organization header. */
export function getJson<T>(path: string, organizationId?: string) {
  return sendJson<T>(path, undefined, { method: 'GET', organizationId });
}

/** Maps 422 problem field paths ("body.slug") to form field names ("slug"). */
export function fieldErrors(problem: Partial<Problem>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const error of problem.errors ?? []) {
    const field = error.path.replace(/^body\./, '');
    result[field] ??= error.message;
  }
  return result;
}

export function setActiveOrganization(organizationId: string) {
  document.cookie = `fsm_org=${organizationId}; Path=/; Max-Age=${60 * 60 * 24 * 365}; SameSite=Lax`;
}
