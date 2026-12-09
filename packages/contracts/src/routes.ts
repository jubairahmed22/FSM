import { healthRoutes } from './health.js';
import type { RouteContract } from './route.js';

/** Every implemented route. The API refuses to boot if a handler or contract is unmatched. */
export const ROUTES: readonly RouteContract[] = [...Object.values(healthRoutes)];
