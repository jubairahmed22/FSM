import { Inject, Injectable } from '@nestjs/common';
import type { Member, UpdateMemberInput, UpdateMemberProfileInput } from '@fsm/contracts';
import {
  and,
  asc,
  branches,
  currentBranchScope,
  eq,
  inArray,
  memberships,
  ne,
  recordAuditEvent,
  rolePermissions,
  roles,
  sql,
  users,
  withTenant,
  type DatabaseHandle,
  type Transaction,
} from '@fsm/database';
import { ApiError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { DATABASE } from '../../database/database.module.js';

@Injectable()
export class MembersService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  list(tenant: TenantContext): Promise<Member[]> {
    return withTenant(this.database.db, tenant, async (tx) => {
      const rows = await select(tx)
        .where(eq(memberships.organizationId, tenant.organizationId))
        .orderBy(asc(users.name));
      return rows.map(toMember);
    });
  }

  /**
   * Role changes and deactivation. Guards (PRD 5.3): nobody changes their own membership; the
   * actor must hold every permission of both the current and the new role, so an admin cannot
   * demote or deactivate an owner; and an organization always keeps one active owner.
   */
  update(tenant: TenantContext, membershipId: string, input: UpdateMemberInput): Promise<Member> {
    return withTenant(this.database.db, tenant, async (tx) => {
      const [row] = await select(tx)
        .where(eq(memberships.id, membershipId))
        .for('update', { of: memberships });
      if (!row) throw new ApiError(404, 'member_not_found', 'Team member not found.');
      const before = toMember(row);
      if (before.user.id === tenant.userId) {
        throw new ApiError(
          409,
          'cannot_change_self',
          'Ask another owner or admin to change your own access.',
        );
      }
      await assertHoldsRole(tx, tenant, before.role.id);

      const roleId = input.roleId ?? before.role.id;
      const status = input.status ?? before.status;
      let newRole = before.role;
      if (roleId !== before.role.id) {
        const [role] = await tx
          .select({ id: roles.id, name: roles.name, systemKey: roles.systemKey })
          .from(roles)
          .where(eq(roles.id, roleId));
        if (!role) throw new ApiError(422, 'role_not_found', 'Choose one of this team’s roles.');
        await assertHoldsRole(tx, tenant, role.id);
        newRole = role;
      }

      const losesOwner =
        before.role.systemKey === 'owner' &&
        before.status === 'active' &&
        (newRole.systemKey !== 'owner' || status !== 'active');
      if (losesOwner) {
        const [{ owners }] = (await tx
          .select({ owners: sql<number>`count(*)::int` })
          .from(memberships)
          .innerJoin(roles, eq(roles.id, memberships.roleId))
          .where(
            and(
              eq(roles.systemKey, 'owner'),
              eq(memberships.status, 'active'),
              ne(memberships.id, membershipId),
            ),
          )) as [{ owners: number }];
        if (owners === 0) {
          throw new ApiError(409, 'last_owner', 'An organization needs at least one active owner.');
        }
      }

      if (roleId === before.role.id && status === before.status) return before;
      await tx.update(memberships).set({ roleId, status }).where(eq(memberships.id, membershipId));

      const request = currentRequestContext();
      if (roleId !== before.role.id) {
        await recordAuditEvent(tx, {
          organizationId: tenant.organizationId,
          actor: { type: 'user', userId: tenant.userId },
          action: 'membership.role_changed',
          entityType: 'membership',
          entityId: membershipId,
          request,
          metadata: {
            userId: before.user.id,
            from: { roleId: before.role.id, roleName: before.role.name },
            to: { roleId: newRole.id, roleName: newRole.name },
          },
        });
      }
      if (status !== before.status) {
        await recordAuditEvent(tx, {
          organizationId: tenant.organizationId,
          actor: { type: 'user', userId: tenant.userId },
          action: status === 'active' ? 'membership.reactivated' : 'membership.deactivated',
          entityType: 'membership',
          entityId: membershipId,
          request,
          metadata: { userId: before.user.id },
        });
      }
      const [updated] = await select(tx).where(eq(memberships.id, membershipId));
      return toMember(updated!);
    });
  }

  /**
   * Job title, skills and working hours (TEAM-001/002). Anyone with `users.manage` may edit any
   * profile, their own included; every change is audited with before and after values.
   */
  updateProfile(
    tenant: TenantContext,
    membershipId: string,
    input: UpdateMemberProfileInput,
  ): Promise<Member> {
    return withTenant(this.database.db, tenant, async (tx) => {
      const [row] = await select(tx)
        .where(eq(memberships.id, membershipId))
        .for('update', { of: memberships });
      if (!row) throw new ApiError(404, 'member_not_found', 'Team member not found.');
      if (row.version !== input.version) {
        throw new ApiError(
          409,
          'version_conflict',
          'Someone else changed this profile. Reload and try again.',
        );
      }
      const before = toMember(row);
      const changes: Partial<typeof memberships.$inferInsert> = {};
      const from: Record<string, unknown> = {};
      const to: Record<string, unknown> = {};
      if (input.jobTitle !== undefined && input.jobTitle !== before.jobTitle) {
        changes.jobTitle = input.jobTitle;
        from.jobTitle = before.jobTitle;
        to.jobTitle = input.jobTitle;
      }
      if (input.skills !== undefined) {
        const skills = uniqueSkills(input.skills);
        if (skills.join('\n') !== before.skills.join('\n')) {
          changes.skills = skills;
          from.skills = before.skills;
          to.skills = skills;
        }
      }
      if (
        input.workingHours !== undefined &&
        JSON.stringify(input.workingHours) !== JSON.stringify(before.workingHours)
      ) {
        changes.workingHours = input.workingHours;
        from.workingHours = before.workingHours;
        to.workingHours = input.workingHours;
      }
      if (input.branchScope !== undefined) {
        if (before.user.id === tenant.userId && input.branchScope !== null) {
          throw new ApiError(
            403,
            'branch_scope_not_editable',
            'You cannot limit your own branch access. Ask another owner or admin.',
          );
        }
        const scope = await this.validBranchScope(tx, tenant, input.branchScope);
        const beforeIds = before.branchScope?.map((b) => b.id).sort() ?? null;
        if (JSON.stringify(scope && [...scope].sort()) !== JSON.stringify(beforeIds)) {
          changes.branchScope = scope;
          from.branchScope = beforeIds;
          to.branchScope = scope;
        }
      }
      if (Object.keys(changes).length === 0) return before;
      await tx
        .update(memberships)
        .set({ ...changes, version: sql`${memberships.version} + 1` })
        .where(eq(memberships.id, membershipId));
      await recordAuditEvent(tx, {
        organizationId: tenant.organizationId,
        actor: { type: 'user', userId: tenant.userId },
        action: 'membership.profile_updated',
        entityType: 'membership',
        entityId: membershipId,
        request: currentRequestContext(),
        metadata: { userId: before.user.id, changed: Object.keys(to), from, to },
      });
      const [updated] = await select(tx).where(eq(memberships.id, membershipId));
      return toMember(updated!);
    });
  }

  /**
   * ORG-005: only members who see every branch may set branch scopes, so nobody can widen their
   * own reach. Every branch named must belong to the organization and be active.
   */
  private async validBranchScope(
    tx: Transaction,
    tenant: TenantContext,
    scope: string[] | null,
  ): Promise<string[] | null> {
    if ((await currentBranchScope(tx)) !== null) {
      throw new ApiError(
        403,
        'branch_scope_not_editable',
        'Only someone who works across every branch can change branch access.',
      );
    }
    if (scope === null) return null;
    const found = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(
        and(
          eq(branches.organizationId, tenant.organizationId),
          eq(branches.status, 'active'),
          inArray(branches.id, scope),
        ),
      );
    if (found.length !== new Set(scope).size) {
      throw new ApiError(422, 'branch_unavailable', 'Choose active branches only.');
    }
    return [...new Set(scope)];
  }
}

/** First spelling wins; duplicates differing only in case are dropped. */
function uniqueSkills(skills: readonly string[]) {
  const seen = new Set<string>();
  return skills.filter((s) => {
    const key = s.toLocaleLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function assertHoldsRole(tx: Transaction, tenant: TenantContext, roleId: string) {
  const granted = await tx
    .select({ key: rolePermissions.permissionKey })
    .from(rolePermissions)
    .where(eq(rolePermissions.roleId, roleId));
  if (granted.some(({ key }) => !tenant.permissions.has(key))) {
    throw new ApiError(
      403,
      'role_not_grantable',
      'You cannot change access for a role with permissions you do not have.',
    );
  }
}

function select(tx: Transaction) {
  return tx
    .select({
      id: memberships.id,
      status: memberships.status,
      joinedAt: memberships.createdAt,
      userId: users.id,
      userName: users.name,
      userEmail: users.email,
      roleId: roles.id,
      roleName: roles.name,
      roleSystemKey: roles.systemKey,
      jobTitle: memberships.jobTitle,
      skills: memberships.skills,
      workingHours: memberships.workingHours,
      branchScope: sql<{ id: string; name: string }[] | null>`(
        select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) order by b.name)
        from ${branches} b where b.id = any(${memberships.branchScope})
      )`,
      version: memberships.version,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .innerJoin(roles, eq(roles.id, memberships.roleId))
    .$dynamic();
}

function toMember(r: {
  id: string;
  status: 'active' | 'deactivated';
  joinedAt: Date;
  userId: string;
  userName: string;
  userEmail: string;
  roleId: string;
  roleName: string;
  roleSystemKey: string | null;
  jobTitle: string;
  skills: string[];
  workingHours: { day: number; open: boolean; start: string; end: string }[] | null;
  branchScope: { id: string; name: string }[] | null;
  version: number;
}): Member {
  return {
    id: r.id,
    status: r.status,
    joinedAt: r.joinedAt.toISOString(),
    user: { id: r.userId, name: r.userName, email: r.userEmail },
    role: { id: r.roleId, name: r.roleName, systemKey: r.roleSystemKey },
    jobTitle: r.jobTitle,
    skills: r.skills,
    workingHours: r.workingHours,
    branchScope: r.branchScope,
    version: r.version,
  };
}
