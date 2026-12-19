import { Inject, Injectable } from '@nestjs/common';
import type { CreateRoleInput, RoleSummary, UpdateRoleInput } from '@fsm/contracts';
import {
  and,
  asc,
  eq,
  inArray,
  invitations,
  memberships,
  recordAuditEvent,
  rolePermissions,
  roles,
  sql,
  withTenant,
  type DatabaseHandle,
  type Transaction,
} from '@fsm/database';
import { ApiError, RequestValidationError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { DATABASE } from '../../database/database.module.js';

const roleNotFound = () => new ApiError(404, 'role_not_found', 'Role not found.');

/**
 * PRD 5.2: roles are named sets of catalog permissions. Nobody can hand out, or take away, a
 * permission they do not hold themselves; the Owner role keeps every permission; and nobody edits
 * the role they are signed in with, so a change cannot lock its own author out half way.
 */
@Injectable()
export class RolesService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  list(tenant: TenantContext): Promise<RoleSummary[]> {
    return withTenant(this.database.db, tenant, (tx) => this.summaries(tx));
  }

  create(tenant: TenantContext, input: CreateRoleInput): Promise<RoleSummary> {
    return withTenant(this.database.db, tenant, async (tx) => {
      assertGrantable(tenant, input.permissions, 'body.permissions');
      await assertNameFree(tx, input.name);
      const [role] = await tx
        .insert(roles)
        .values({
          organizationId: tenant.organizationId,
          name: input.name,
          description: input.description,
        })
        .returning({ id: roles.id });
      await setPermissions(tx, tenant.organizationId, role!.id, input.permissions);
      await audit(tx, tenant, 'role.created', role!.id, {
        name: input.name,
        permissions: input.permissions,
      });
      return (await this.summaries(tx, role!.id))[0]!;
    });
  }

  update(tenant: TenantContext, roleId: string, input: UpdateRoleInput): Promise<RoleSummary> {
    return withTenant(this.database.db, tenant, async (tx) => {
      const before = await lockRole(tx, roleId);
      assertEditable(tenant, before);
      if (before.version !== input.version) {
        throw new ApiError(409, 'version_conflict', 'Someone else changed this role. Reload it.');
      }
      if (before.systemKey && input.name !== before.name) {
        throw new RequestValidationError([
          {
            path: 'body.name',
            code: 'system_role_name',
            message: 'Built-in roles keep their name. Create a custom role instead.',
          },
        ]);
      }
      if (input.name !== before.name) await assertNameFree(tx, input.name);
      const current = before.permissions;
      const added = input.permissions.filter((k) => !current.includes(k));
      const removed = current.filter((k) => !input.permissions.includes(k));
      // Both the role as it stands and every change to it must be within the caller's own access.
      assertGrantable(tenant, current, 'params.roleId');
      assertGrantable(tenant, input.permissions, 'body.permissions');
      const unchanged =
        added.length === 0 &&
        removed.length === 0 &&
        input.name === before.name &&
        input.description === before.description;
      if (unchanged) return (await this.summaries(tx, roleId))[0]!;
      await tx
        .update(roles)
        .set({
          name: input.name,
          description: input.description,
          version: sql`${roles.version} + 1`,
        })
        .where(eq(roles.id, roleId));
      if (added.length || removed.length) {
        await setPermissions(tx, tenant.organizationId, roleId, input.permissions);
      }
      await audit(tx, tenant, 'role.updated', roleId, {
        name: input.name,
        ...(input.name !== before.name ? { previousName: before.name } : {}),
        added,
        removed,
      });
      return (await this.summaries(tx, roleId))[0]!;
    });
  }

  remove(tenant: TenantContext, roleId: string): Promise<void> {
    return withTenant(this.database.db, tenant, async (tx) => {
      const before = await lockRole(tx, roleId);
      if (before.systemKey) {
        throw new ApiError(409, 'role_locked', 'Built-in roles cannot be deleted.');
      }
      assertEditable(tenant, before);
      assertGrantable(tenant, before.permissions, 'params.roleId');
      const [{ members }] = (await tx
        .select({ members: sql<number>`count(*)::int` })
        .from(memberships)
        .where(eq(memberships.roleId, roleId))) as [{ members: number }];
      const [{ pending }] = (await tx
        .select({ pending: sql<number>`count(*)::int` })
        .from(invitations)
        .where(and(eq(invitations.roleId, roleId), eq(invitations.status, 'pending')))) as [
        { pending: number },
      ];
      if (members > 0 || pending > 0) {
        throw new ApiError(
          409,
          'role_in_use',
          'Move the members and pending invitations on this role to another role first.',
        );
      }
      const used = await tx
        .select({ id: invitations.id })
        .from(invitations)
        .where(eq(invitations.roleId, roleId))
        .limit(1);
      if (used.length > 0) {
        // Accepted or revoked invitations still name the role; keep it for their history.
        throw new ApiError(
          409,
          'role_in_use',
          'This role is named in past invitations, so it stays. Remove its permissions instead.',
        );
      }
      await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, roleId));
      await tx.delete(roles).where(eq(roles.id, roleId));
      await audit(tx, tenant, 'role.deleted', roleId, {
        name: before.name,
        permissions: before.permissions,
      });
    });
  }

  private async summaries(tx: Transaction, onlyId?: string): Promise<RoleSummary[]> {
    const roleRows = await tx
      .select({
        id: roles.id,
        name: roles.name,
        systemKey: roles.systemKey,
        description: roles.description,
        version: roles.version,
      })
      .from(roles)
      .where(onlyId ? eq(roles.id, onlyId) : undefined)
      .orderBy(asc(roles.createdAt), asc(roles.name));
    if (roleRows.length === 0) return [];
    const ids = roleRows.map((r) => r.id);
    const grants = await tx
      .select({ roleId: rolePermissions.roleId, key: rolePermissions.permissionKey })
      .from(rolePermissions)
      .where(inArray(rolePermissions.roleId, ids));
    const counts = await tx
      .select({ roleId: memberships.roleId, n: sql<number>`count(*)::int` })
      .from(memberships)
      .where(inArray(memberships.roleId, ids))
      .groupBy(memberships.roleId);
    return roleRows.map((role) => ({
      ...role,
      permissions: grants
        .filter((g) => g.roleId === role.id)
        .map((g) => g.key)
        .sort(),
      memberCount: counts.find((c) => c.roleId === role.id)?.n ?? 0,
    }));
  }
}

type LockedRole = {
  id: string;
  name: string;
  description: string;
  systemKey: string | null;
  version: number;
  permissions: string[];
};

async function lockRole(tx: Transaction, roleId: string): Promise<LockedRole> {
  const [role] = await tx
    .select({
      id: roles.id,
      name: roles.name,
      description: roles.description,
      systemKey: roles.systemKey,
      version: roles.version,
    })
    .from(roles)
    .where(eq(roles.id, roleId))
    .for('update');
  if (!role) throw roleNotFound();
  const grants = await tx
    .select({ key: rolePermissions.permissionKey })
    .from(rolePermissions)
    .where(eq(rolePermissions.roleId, roleId));
  return { ...role, permissions: grants.map((g) => g.key).sort() };
}

function assertEditable(tenant: TenantContext, role: LockedRole) {
  if (role.systemKey === 'owner') {
    throw new ApiError(409, 'role_locked', 'The Owner role always has every permission.');
  }
  if (role.id === tenant.roleId) {
    throw new ApiError(
      409,
      'own_role',
      'You cannot change the role you are signed in with. Ask another owner or admin.',
    );
  }
}

function assertGrantable(tenant: TenantContext, keys: readonly string[], path: string) {
  const missing = keys.filter((k) => !tenant.permissions.has(k));
  if (missing.length > 0) {
    throw new ApiError(
      403,
      'role_not_grantable',
      'You cannot give or change permissions you do not have yourself.',
      { path, missing },
    );
  }
}

async function assertNameFree(tx: Transaction, name: string) {
  const [taken] = await tx
    .select({ id: roles.id })
    .from(roles)
    .where(sql`lower(${roles.name}) = lower(${name})`);
  if (taken) {
    throw new RequestValidationError([
      { path: 'body.name', code: 'name_taken', message: 'Another role already has this name.' },
    ]);
  }
}

async function setPermissions(
  tx: Transaction,
  organizationId: string,
  roleId: string,
  keys: readonly string[],
) {
  await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, roleId));
  if (keys.length > 0) {
    await tx
      .insert(rolePermissions)
      .values(keys.map((permissionKey) => ({ organizationId, roleId, permissionKey })));
  }
}

function audit(
  tx: Transaction,
  tenant: TenantContext,
  action: string,
  roleId: string,
  metadata: Record<string, unknown>,
) {
  return recordAuditEvent(tx, {
    organizationId: tenant.organizationId,
    actor: { type: 'user', userId: tenant.userId },
    action,
    entityType: 'role',
    entityId: roleId,
    request: currentRequestContext(),
    metadata,
  });
}
