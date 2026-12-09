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
   * Access rule. `public` routes need no session. Otherwise a permission key from @fsm/domain is
   * required; the API is deny-by-default (PRD 5.3).
   */
  access: { public: true } | { public: false; permission: string };
  request?: {
    params?: z.ZodType;
    query?: z.ZodType;
    body?: z.ZodType;
  };
  /** Requires an Idempotency-Key header (PRD 9.1). */
  idempotent?: boolean;
  responses: Partial<Record<200 | 201 | 202 | 204, z.ZodType | null>>;
  /** Documented error statuses besides 401/403/422/429/500, which every route may return. */
  errors?: readonly (400 | 404 | 409 | 412 | 503)[];
}

export const defineRoute = <const T extends RouteContract>(route: T): T => route;
