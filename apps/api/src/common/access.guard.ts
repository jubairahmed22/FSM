import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { fromNodeHeaders } from 'better-auth/node';
import { z } from 'zod';
import type { RouteContract } from '@fsm/contracts';
import {
  and,
  eq,
  memberships,
  organizations,
  rolePermissions,
  withTenant,
  type DatabaseHandle,
} from '@fsm/database';
import { DATABASE } from '../database/database.module.js';
import { AUTH, type Auth } from '../modules/identity/auth.js';
import { ApiError } from './api-error.js';
import { CONTRACT_METADATA } from './contract.js';
import type { AuthedRequest, TenantContext } from './request-auth.js';

const OrganizationIdHeader = z.uuid();

/**
 * Deny-by-default access guard (PRD 5.3, ADR-0003). Resolves the session, then — for
 * organization routes — the caller's active membership and role permissions from the database.
 * The X-Organization-Id header only selects an organization; it never grants access.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(AUTH) private readonly auth: Auth,
    @Inject(DATABASE) private readonly database: DatabaseHandle,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const route = this.reflector.get<RouteContract | undefined>(
      CONTRACT_METADATA,
      ctx.getHandler(),
    );
    if (!route) throw new ApiError(500, 'missing_contract');
    if (route.access.kind === 'public') return true;

    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    const status = (session?.user as { status?: string } | undefined)?.status;
    if (!session || status !== 'active') {
      throw new ApiError(401, 'unauthenticated', 'Sign in to continue.');
    }
    req.user = {
      id: session.user.id,
      email: session.user.email,
      name: session.user.name,
      emailVerified: session.user.emailVerified,
      sessionId: session.session.id,
    };
    if (route.access.kind === 'authenticated') return true;

    const parsed = OrganizationIdHeader.safeParse(req.header('x-organization-id'));
    if (!parsed.success) {
      throw new ApiError(
        400,
        'organization_header_required',
        'Send X-Organization-Id with a valid organization id.',
      );
    }
    const tenant = await this.loadTenant(parsed.data, session.user.id);
    if (!tenant) {
      // Same answer whether the organization is missing or the caller is not a member.
      throw new ApiError(404, 'organization_not_found', 'Organization not found.');
    }
    const permission = route.access.permission;
    const anyOf = route.access.anyPermission;
    if (
      (permission && !tenant.permissions.has(permission)) ||
      (anyOf && !anyOf.some((p) => tenant.permissions.has(p)))
    ) {
      throw new ApiError(403, 'forbidden', 'Your role does not allow this action.');
    }
    req.tenant = tenant;
    return true;
  }

  private loadTenant(organizationId: string, userId: string): Promise<TenantContext | null> {
    return withTenant(this.database.db, { organizationId, userId }, async (tx) => {
      const [membership] = await tx
        .select({ id: memberships.id, roleId: memberships.roleId, orgStatus: organizations.status })
        .from(memberships)
        .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
        .where(
          and(
            eq(memberships.organizationId, organizationId),
            eq(memberships.userId, userId),
            eq(memberships.status, 'active'),
          ),
        );
      if (!membership || membership.orgStatus !== 'active') return null;
      const permissions = await tx
        .select({ key: rolePermissions.permissionKey })
        .from(rolePermissions)
        .where(eq(rolePermissions.roleId, membership.roleId));
      return {
        organizationId,
        userId,
        membershipId: membership.id,
        roleId: membership.roleId,
        permissions: new Set(permissions.map((p) => p.key)),
      };
    });
  }
}
