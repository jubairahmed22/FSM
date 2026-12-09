import { Controller, Inject } from '@nestjs/common';
import { meRoutes, type Me } from '@fsm/contracts';
import {
  and,
  asc,
  eq,
  memberships,
  organizations,
  roles,
  users,
  withUser,
  type DatabaseHandle,
} from '@fsm/database';
import { Contract } from '../../common/contract.js';
import { CurrentUser, type AuthenticatedUser } from '../../common/request-auth.js';
import { DATABASE } from '../../database/database.module.js';

@Controller()
export class MeController {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  @Contract(meRoutes.get)
  async me(@CurrentUser() user: AuthenticatedUser): Promise<Me> {
    return withUser(this.database.db, user.id, async (tx) => {
      const [profile] = await tx
        .select({
          id: users.id,
          email: users.email,
          name: users.name,
          emailVerified: users.emailVerified,
        })
        .from(users)
        .where(eq(users.id, user.id));
      const rows = await tx
        .select({
          organizationId: organizations.id,
          displayName: organizations.displayName,
          slug: organizations.slug,
          roleId: roles.id,
          roleName: roles.name,
          systemKey: roles.systemKey,
        })
        .from(memberships)
        .innerJoin(organizations, eq(organizations.id, memberships.organizationId))
        .innerJoin(roles, eq(roles.id, memberships.roleId))
        .where(and(eq(memberships.userId, user.id), eq(memberships.status, 'active')))
        .orderBy(asc(organizations.displayName));
      return {
        user: profile!,
        memberships: rows.map((r) => ({
          organizationId: r.organizationId,
          displayName: r.displayName,
          slug: r.slug,
          role: { id: r.roleId, name: r.roleName, systemKey: r.systemKey },
        })),
      };
    });
  }
}
