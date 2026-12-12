import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  sessionId: string;
}

/** Resolved by AccessGuard for organization routes (ADR-0003). */
export interface TenantContext {
  organizationId: string;
  userId: string;
  membershipId: string;
  roleId: string;
  permissions: ReadonlySet<string>;
  /**
   * VIS-020: set only on the context the collaborations service builds for an external
   * collaborator; it confines project visibility to that one project. Never set by the guard.
   */
  collaboratorProjectId?: string;
  /** VIS-020: the collaborator acting, recorded on what they upload. */
  collaboratorId?: string;
}

export type AuthedRequest = Request & { user?: AuthedUserHolder; tenant?: TenantContext };
type AuthedUserHolder = AuthenticatedUser;

/** The signed-in user. Only valid on `authenticated` and `organization` routes. */
export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AuthenticatedUser => {
    const user = ctx.switchToHttp().getRequest<AuthedRequest>().user;
    if (!user) throw new Error('CurrentUser used on a route without authentication');
    return user;
  },
);

/** The verified tenant context. Only valid on `organization` routes. */
export const Tenant = createParamDecorator((_: unknown, ctx: ExecutionContext): TenantContext => {
  const tenant = ctx.switchToHttp().getRequest<AuthedRequest>().tenant;
  if (!tenant) throw new Error('Tenant used on a route without organization access');
  return tenant;
});
