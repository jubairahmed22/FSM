import 'server-only';

/** Base URL the Next.js server uses to reach the API (never exposed to the browser). */
export const API_INTERNAL_URL = process.env.API_INTERNAL_URL ?? 'http://localhost:4000';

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
