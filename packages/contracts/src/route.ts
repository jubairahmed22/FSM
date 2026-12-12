import type { z } from 'zod';

export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

/**
 * A route contract: the single source of truth for path, method, auth, validation and the
 * OpenAPI document. The API binds handlers with @Contract(route), so a handler cannot drift from
 * its contract, and response bodies are parsed through `responses[status]`, which strips any
 * field the contract does not declare.
 */
export interface RouteContract {
  operationId: string;
  method: HttpMethod;
  /** OpenAPI-style path relative to /api/v1, e.g. "/customers/{id}". */
  path: string;
  summary: string;
  tags: readonly string[];
  /**
   * Access rule (ADR-0003). The API is deny-by-default (PRD 5.3):
   * - `public`: no session.
   * - `authenticated`: a signed-in user, no organization context.
   * - `organization`: a signed-in active member of the organization named by X-Organization-Id;
   *   `permission`, when set, must be granted by the member's role.
   */
  access: RouteAccess;
  request?: {
    params?: z.ZodType;
    query?: z.ZodType;
    body?: z.ZodType;
  };
  /**
   * Media type of the success body. Defaults to JSON; `text/csv` and `application/pdf` routes
   * return `{ filename, body }` and are served as a download.
   */
  produces?: 'application/json' | 'text/csv' | 'application/pdf' | 'image/jpeg';
  /** Requires an Idempotency-Key header (PRD 9.1). */
  idempotent?: boolean;
  responses: Partial<Record<200 | 201 | 202 | 204, z.ZodType | null>>;
  /** Documented error statuses besides 401/403/422/429/500, which every route may return. */
  errors?: readonly (400 | 404 | 409 | 412 | 503)[];
}

export type RouteAccess =
  | { kind: 'public' }
  | { kind: 'authenticated' }
  | {
      kind: 'organization';
      /** Required permission. */
      permission?: string;
      /** Any one of these is enough; the service then narrows what the caller sees. */
      anyPermission?: readonly string[];
    };

export const defineRoute = <const T extends RouteContract>(route: T): T => route;
