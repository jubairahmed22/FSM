import { Controller, Inject } from '@nestjs/common';
import {
  organizationRoutes,
  type CreateOrganizationInput,
  type CurrentOrganization,
  type Organization,
} from '@fsm/contracts';
import {
  eq,
  organizations,
  organizationSettings,
  roles,
  withTenant,
  type DatabaseHandle,
} from '@fsm/database';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import {
  CurrentUser,
  Tenant,
  type AuthenticatedUser,
  type TenantContext,
} from '../../common/request-auth.js';
import { DATABASE } from '../../database/database.module.js';
import { OrganizationProvisioningService } from './organization-provisioning.service.js';

const ORGANIZATION_COLUMNS = {
  id: organizations.id,
  name: organizations.name,
  displayName: organizations.displayName,
  slug: organizations.slug,
  countryCode: organizations.countryCode,
  defaultCurrency: organizations.defaultCurrency,
  timezone: organizations.timezone,
  locale: organizations.locale,
  status: organizations.status,
};

@Controller()
export class OrganizationsController {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(OrganizationProvisioningService)
    private readonly provisioning: OrganizationProvisioningService,
  ) {}

  /** ORG-001: the signed-in user creates an organization and becomes its owner. */
  @Contract(organizationRoutes.create)
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Input('body') body: CreateOrganizationInput,
  ): Promise<Organization> {
    const { organizationId } = await this.provisioning.provision({
      ownerUserId: user.id,
      organization: body,
    });
    return withTenant(this.database.db, { organizationId, userId: user.id }, async (tx) => {
      const [organization] = await tx
        .select(ORGANIZATION_COLUMNS)
        .from(organizations)
        .where(eq(organizations.id, organizationId));
      return organization!;
    });
  }

  @Contract(organizationRoutes.current)
  async current(@Tenant() tenant: TenantContext): Promise<CurrentOrganization> {
    return withTenant(this.database.db, tenant, async (tx) => {
      const [organization] = await tx
        .select({
          ...ORGANIZATION_COLUMNS,
          dateFormat: organizationSettings.dateFormat,
          timeFormat: organizationSettings.timeFormat,
        })
        .from(organizations)
        .innerJoin(organizationSettings, eq(organizationSettings.organizationId, organizations.id))
        .where(eq(organizations.id, tenant.organizationId));
      const [role] = await tx
        .select({ id: roles.id, name: roles.name, systemKey: roles.systemKey })
        .from(roles)
        .where(eq(roles.id, tenant.roleId));
      return {
        ...organization!,
        membership: {
          id: tenant.membershipId,
          role: role!,
          permissions: [...tenant.permissions].sort(),
        },
      };
    });
  }
}
