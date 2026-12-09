import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';
import { v7 as uuidv7 } from 'uuid';
import type { RequestContext } from '@fsm/database';

const storage = new AsyncLocalStorage<RequestContext & { requestId: string }>();
const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{8,128}$/;

export const REQUEST_ID_HEADER = 'x-request-id';

/**
 * Assigns a correlation id to every request (PRD 12 observability): a well-formed incoming
 * X-Request-Id is kept so traces join up across services, anything else is replaced.
 */
export function requestContextMiddleware(req: Request, res: Response, next: NextFunction) {
  const incoming = req.header(REQUEST_ID_HEADER);
  const requestId = incoming && SAFE_REQUEST_ID.test(incoming) ? incoming : uuidv7();
  (req as Request & { id: string }).id = requestId;
  res.setHeader('X-Request-Id', requestId);
  storage.run(
    {
      requestId,
      ipAddress: req.ip ?? null,
      userAgent: req.header('user-agent')?.slice(0, 512) ?? null,
    },
    next,
  );
}

/** Request context for audit events; undefined outside an HTTP request (e.g. scripts). */
export function currentRequestContext() {
  return storage.getStore();
}

export function currentRequestId(): string | undefined {
  return storage.getStore()?.requestId;
}
