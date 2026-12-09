import { Controller, Inject } from '@nestjs/common';
import {
  settingsRoutes,
  type BusinessSettings,
  type UpdateBusinessSettingsInput,
} from '@fsm/contracts';
import {
  and,
  eq,
  organizationSettings,
  organizations,
  recordAuditEvent,
  sql,
  withTenant,
  type DatabaseHandle,
  type Transaction,
} from '@fsm/database';
import { ApiError } from '../../common/api-error.js';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { DATABASE } from '../../database/database.module.js';

@Controller()
export class SettingsController {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  @Contract(settingsRoutes.getBusiness)
  getBusiness(@Tenant() tenant: TenantContext): Promise<BusinessSettings> {
    return withTenant(this.database.db, tenant, (tx) => load(tx, tenant.organizationId));
  }

  /**
   * ORG-002 / CFG-001: full replace with optimistic concurrency. New records pick up the new
   * values; issued documents keep their own snapshots (EPIC-06/10).
   */
  @Contract(settingsRoutes.updateBusiness)
  updateBusiness(
    @Tenant() tenant: TenantContext,
    @Input('body') body: UpdateBusinessSettingsInput,
  ): Promise<BusinessSettings> {
    return withTenant(this.database.db, tenant, async (tx) => {
      const before = await load(tx, tenant.organizationId, true);
      if (before.version !== body.version) {
        throw new ApiError(
          409,
          'edit_conflict',
          'Someone else saved these settings while you were editing. Reload to see their changes.',
        );
      }
      const { organization, version: _version, ...settings } = body;
      await tx
        .update(organizations)
        .set(organization)
        .where(eq(organizations.id, tenant.organizationId));
      await tx
        .update(organizationSettings)
        .set({ ...settings, version: sql`${organizationSettings.version} + 1` })
        .where(
          and(
            eq(organizationSettings.organizationId, tenant.organizationId),
            eq(organizationSettings.version, body.version),
          ),
        );
      const after = await load(tx, tenant.organizationId);

      const changed = changedFields(before, after);
      if (changed.length > 0) {
        await recordAuditEvent(tx, {
          organizationId: tenant.organizationId,
          actor: { type: 'user', userId: tenant.userId },
          action: 'organization.settings_updated',
          entityType: 'organization',
          entityId: tenant.organizationId,
          request: currentRequestContext(),
          metadata: { changed, version: after.version },
        });
      }
      return after;
    });
  }
}

async function load(tx: Transaction, organizationId: string, forUpdate = false) {
  const query = tx
    .select({ organization: organizations, settings: organizationSettings })
    .from(organizationSettings)
    .innerJoin(organizations, eq(organizations.id, organizationSettings.organizationId))
    .where(eq(organizationSettings.organizationId, organizationId));
  const [row] = await (forUpdate ? query.for('update', { of: organizationSettings }) : query);
  if (!row) throw new ApiError(404, 'settings_not_found', 'Settings not found.');
  const { organization: o, settings: s } = row;
  return {
    organization: {
      name: o.name,
      displayName: o.displayName,
      slug: o.slug,
      countryCode: o.countryCode,
      defaultCurrency: o.defaultCurrency,
      timezone: o.timezone,
      locale: o.locale,
    },
    businessHours: s.businessHours,
    serviceAddress: s.serviceAddress ?? null,
    contactEmail: s.contactEmail ?? null,
    contactPhone: s.contactPhone ?? null,
    invoiceEmail: s.invoiceEmail ?? null,
    invoicePhone: s.invoicePhone ?? null,
    taxRegistrationNumber: s.taxRegistrationNumber ?? null,
    dateFormat: s.dateFormat,
    timeFormat: s.timeFormat,
    defaultVisitMinutes: s.defaultVisitMinutes,
    version: s.version,
    updatedAt: s.updatedAt.toISOString(),
  } satisfies BusinessSettings;
}

/** Names of changed settings, e.g. ["organization.timezone", "businessHours"]. Values are not copied. */
function changedFields(before: BusinessSettings, after: BusinessSettings): string[] {
  const changed: string[] = [];
  for (const key of Object.keys(
    before.organization,
  ) as (keyof BusinessSettings['organization'])[]) {
    if (before.organization[key] !== after.organization[key]) changed.push(`organization.${key}`);
  }
  for (const key of Object.keys(before) as (keyof BusinessSettings)[]) {
    if (key === 'organization' || key === 'version' || key === 'updatedAt') continue;
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) changed.push(key);
  }
  return changed;
}
