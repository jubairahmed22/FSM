import type { NextFunction, Request, Response } from 'express';
import { REQUEST_ID_HEADER } from './request-context.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Refuses state-changing requests that a browser sent from another site (PRD 11.1). Session
 * cookies are SameSite=Lax already; this is the second line. Requests without an Origin header
 * (server-side rendering, scripts, tests) are let through: only browsers send one, and a browser
 * always does for a cross-site POST.
 */
export function originCheck(allowed: readonly string[]) {
  const origins = new Set(allowed.map((o) => new URL(o).origin));
  return (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (SAFE_METHODS.has(req.method) || !origin || origins.has(origin)) return next();
    res
      .status(403)
      .type('application/problem+json')
      .send(
        JSON.stringify({
          type: 'urn:fsm:problem:cross_site_request',
          title: 'Forbidden',
          status: 403,
          code: 'cross_site_request',
          correlation_id: res.getHeader(REQUEST_ID_HEADER) ?? null,
          detail: 'This request came from another site and was refused.',
        }),
      );
  };
}
