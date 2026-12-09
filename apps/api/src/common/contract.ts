import {
  applyDecorators,
  HttpCode,
  RequestMapping,
  RequestMethod,
  SetMetadata,
} from '@nestjs/common';
import type { RouteContract } from '@fsm/contracts';

export const CONTRACT_METADATA = 'fsm:contract';

const METHODS: Record<RouteContract['method'], RequestMethod> = {
  get: RequestMethod.GET,
  post: RequestMethod.POST,
  put: RequestMethod.PUT,
  patch: RequestMethod.PATCH,
  delete: RequestMethod.DELETE,
};

/** "/customers/{id}" → "customers/:id" */
export function toNestPath(path: string): string {
  return path.replace(/^\//, '').replace(/\{(\w+)\}/g, ':$1');
}

export function successStatus(route: RouteContract): number {
  const statuses = Object.keys(route.responses).map(Number);
  if (statuses.length !== 1) {
    throw new Error(`${route.operationId}: declare exactly one success response`);
  }
  return statuses[0]!;
}

/**
 * Binds a handler to its contract: HTTP method, path and success status come from the contract,
 * so they cannot drift. Raw @Get/@Post decorators are rejected at boot (contract coverage).
 */
export function Contract(route: RouteContract) {
  return applyDecorators(
    RequestMapping({ path: toNestPath(route.path), method: METHODS[route.method] }),
    HttpCode(successStatus(route)),
    SetMetadata(CONTRACT_METADATA, route),
  );
}
