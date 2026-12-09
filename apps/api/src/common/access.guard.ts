import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { RouteContract } from '@fsm/contracts';
import { ApiError } from './api-error.js';
import { CONTRACT_METADATA } from './contract.js';

/**
 * Deny-by-default access guard (PRD 5.3). A route is reachable without a session only when its
 * contract says `public: true`. Session authentication, tenant context and permission checks are
 * added here in Sprint 2 (PLAT-007 / EPIC-02); until then every protected route returns 401.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const route = this.reflector.get<RouteContract | undefined>(
      CONTRACT_METADATA,
      ctx.getHandler(),
    );
    if (!route) throw new ApiError(500, 'missing_contract');
    if (route.access.public) return true;
    throw new ApiError(401, 'unauthenticated', 'Sign in to continue.');
  }
}
