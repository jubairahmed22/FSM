import { healthRoutes } from './health.js';
import { meRoutes } from './me.js';
import { organizationRoutes } from './organizations.js';
import type { RouteContract } from './route.js';

/** Every implemented route. The API refuses to boot if a handler or contract is unmatched. */
export const ROUTES: readonly RouteContract[] = [
  ...Object.values(healthRoutes),
  ...Object.values(meRoutes),
  ...Object.values(organizationRoutes),
];
