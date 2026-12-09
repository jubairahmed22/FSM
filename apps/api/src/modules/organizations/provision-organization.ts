import {
  branches,
  DEFAULT_PREFIXES,
  DOCUMENT_TYPES,
  documentSequences,
  enqueueOutboxEvent,
  eq,
  memberships,
  newId,
  organizationSettings,
  organizations,
  recordAuditEvent,
  rolePermissions,
  roles,
  users,
  withTenant,
  type Database,
  type RequestContext,
} from '@fsm/database';
import { CreateOrganizationSchema, type CreateOrganizationInput } from '@fsm/contracts';
import {
  DEFAULT_BUSINESS_HOURS,
  ROLE_TEMPLATES,
  SYSTEM_ROLE_KEYS,
  type SystemRoleKey,
} from '@fsm/domain';
import { ApiError, pgErrorOf } from '../../common/api-error.js';

export interface ProvisionOrganizationInput {
  ownerUserId: string;
  organization: CreateOrganizationInput;
  request?: RequestContext;
}

export interface ProvisionedOrganization {
  organizationId: string;
  defaultBranchId: string;
  ownerMembershipId: string;
  roleIds: Record<SystemRoleKey, string>;
}

/**
 * ORG-001 / PLAT-006: creates the tenant root with explicit defaults, a default branch, editable
 * copies of the system roles, the owner membership, an audit event and an outbox event — all in
 * one transaction, so a failure leaves nothing behind.
 */
export async function provisionOrganization(
  db: Database,
  input: ProvisionOrganizationInput,
): Promise<ProvisionedOrganization> {
  const org = CreateOrganizationSchema.parse(input.organization);

  // The id is generated first so the transaction can carry RLS context for the new tenant.
  const organizationId = newId();
  try {
    return await withTenant(db, { organizationId, userId: input.ownerUserId }, async (tx) => {
      const [owner] = await tx
        .select({ id: users.id, status: users.status })
        .from(users)
        .where(eq(users.id, input.ownerUserId));
      if (!owner || owner.status !== 'active') {
        throw new ApiError(
          422,
          'owner_not_active',
          'The owner account does not exist or is disabled.',
        );
      }

      await tx.insert(organizations).values({ ...org, id: organizationId });

      await tx
        .insert(organizationSettings)
        .values({ organizationId, businessHours: DEFAULT_BUSINESS_HOURS.map((d) => ({ ...d })) });

      await tx.insert(documentSequences).values(
        DOCUMENT_TYPES.map((documentType) => ({
          organizationId,
          documentType,
          prefix: DEFAULT_PREFIXES[documentType],
        })),
      );

      const [branch] = await tx
        .insert(branches)
        .values({ organizationId, name: 'Main', timezone: org.timezone, isDefault: true })
        .returning({ id: branches.id });

      const roleIds = {} as Record<SystemRoleKey, string>;
      for (const key of SYSTEM_ROLE_KEYS) {
        const template = ROLE_TEMPLATES[key];
        const [role] = await tx
          .insert(roles)
          .values({
            organizationId,
            systemKey: key,
            name: template.name,
            description: template.description,
          })
          .returning({ id: roles.id });
        roleIds[key] = role!.id;
        await tx.insert(rolePermissions).values(
          template.permissions.map((permissionKey) => ({
            organizationId,
            roleId: role!.id,
            permissionKey,
          })),
        );
      }

      const [membership] = await tx
        .insert(memberships)
        .values({ organizationId, userId: owner.id, roleId: roleIds.owner })
        .returning({ id: memberships.id });

      await recordAuditEvent(tx, {
        organizationId,
        actor: { type: 'user', userId: owner.id },
        action: 'organization.created',
        entityType: 'organization',
        entityId: organizationId,
        request: input.request,
        metadata: {
          slug: org.slug,
          countryCode: org.countryCode,
          defaultCurrency: org.defaultCurrency,
          timezone: org.timezone,
          locale: org.locale,
        },
      });
      await enqueueOutboxEvent(tx, {
        organizationId,
        eventType: 'organization.created',
        aggregateType: 'organization',
        aggregateId: organizationId,
        payload: { ownerUserId: owner.id },
      });

      return {
        organizationId,
        defaultBranchId: branch!.id,
        ownerMembershipId: membership!.id,
        roleIds,
      };
    });
  } catch (error) {
    const pg = pgErrorOf(error);
    if (pg?.code === '23505' && pg.constraint === 'organizations_slug_unique') {
      throw new ApiError(
        409,
        'organization_slug_taken',
        'That workspace address is already in use.',
      );
    }
    throw error;
  }
}
