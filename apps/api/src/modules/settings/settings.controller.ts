import { Controller, Inject } from '@nestjs/common';
import {
  LOGO_MAX_BYTES,
  settingsRoutes,
  type BusinessSettings,
  type UpdateBusinessSettingsInput,
  type UpdateWatermarkProfileInput,
  type WatermarkProfile,
} from '@fsm/contracts';
import {
  and,
  DOCUMENT_TYPES,
  documentSequences,
  eq,
  formatDocumentNumber,
  invoices,
  mediaWatermarkProfiles,
  newId,
  organizationSettings,
  organizations,
  quoteRevisions,
  recordAuditEvent,
  reportRevisions,
  sql,
  withTenant,
  type DatabaseHandle,
  type Transaction,
} from '@fsm/database';
import { normalizeDecimal } from '@fsm/domain';
import { ApiError } from '../../common/api-error.js';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { DATABASE } from '../../database/database.module.js';
import { PAYMENT_PROVIDER, type PaymentProviderAdapter } from '../payments/payment-provider.js';
import { ObjectStorage, STORAGE } from '../../storage/storage.js';
import { isOwnUploadKey, sniffImageType, uploadPrefix } from './branding-rules.js';
import { loadWatermarkProfile } from './watermark.js';

type Settings = Omit<BusinessSettings, 'logoUrl' | 'paymentProvider'> & { logoKey: string | null };

/**
 * ORG-004: issued quotes and invoices and generated reports keep the logo they were made with, so
 * a replaced or removed logo stays in storage while any of them points at it.
 */
async function logoInUse(tx: Transaction, organizationId: string, key: string) {
  const checks = [
    tx
      .select({ id: quoteRevisions.id })
      .from(quoteRevisions)
      .where(
        and(
          eq(quoteRevisions.organizationId, organizationId),
          sql`${quoteRevisions.snapshot}->'business'->>'logoKey' = ${key}`,
        ),
      ),
    tx
      .select({ id: invoices.id })
      .from(invoices)
      .where(
        and(
          eq(invoices.organizationId, organizationId),
          sql`${invoices.document}->'business'->>'logoKey' = ${key}`,
        ),
      ),
    tx
      .select({ id: reportRevisions.id })
      .from(reportRevisions)
      .where(
        and(
          eq(reportRevisions.organizationId, organizationId),
          sql`${reportRevisions.content}->'business'->>'logoKey' = ${key}`,
        ),
      ),
  ];
  for (const check of checks) {
    if ((await check.limit(1)).length > 0) return true;
  }
  return false;
}

@Controller()
export class SettingsController {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(STORAGE) private readonly storage: ObjectStorage,
    @Inject(PAYMENT_PROVIDER) private readonly paymentProvider: PaymentProviderAdapter | null,
  ) {}

  @Contract(settingsRoutes.getBusiness)
  async getBusiness(@Tenant() tenant: TenantContext): Promise<BusinessSettings> {
    return this.present(
      await withTenant(this.database.db, tenant, (tx) => load(tx, tenant.organizationId)),
    );
  }

  /**
   * ORG-002 / CFG-001: full replace with optimistic concurrency. New records pick up the new
   * values; issued documents keep their own snapshots (EPIC-06/10).
   */
  @Contract(settingsRoutes.updateBusiness)
  async updateBusiness(
    @Tenant() tenant: TenantContext,
    @Input('body') body: UpdateBusinessSettingsInput,
  ): Promise<BusinessSettings> {
    const saved = await withTenant(this.database.db, tenant, async (tx) => {
      const before = await load(tx, tenant.organizationId, true);
      if (before.version !== body.version) {
        throw new ApiError(
          409,
          'edit_conflict',
          'Someone else saved these settings while you were editing. Reload to see their changes.',
        );
      }
      const { organization, documentPrefixes, version: _version, ...settings } = body;
      for (const documentType of DOCUMENT_TYPES) {
        await tx
          .update(documentSequences)
          .set({ prefix: documentPrefixes[documentType] })
          .where(
            and(
              eq(documentSequences.organizationId, tenant.organizationId),
              eq(documentSequences.documentType, documentType),
            ),
          );
      }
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
    return this.present(saved);
  }

  /** ORG-004: step 1 of a logo change. The browser uploads straight to storage. */
  @Contract(settingsRoutes.presignLogo)
  async presignLogo(
    @Tenant() tenant: TenantContext,
    @Input('body') body: { contentType: string; sizeBytes: number },
  ) {
    const uploadKey = `${uploadPrefix(tenant.organizationId)}${newId()}`;
    const expiresIn = 300;
    const uploadUrl = await this.storage.presignUpload(
      uploadKey,
      body.contentType,
      body.sizeBytes,
      expiresIn,
    );
    return {
      uploadUrl,
      method: 'PUT' as const,
      headers: { 'Content-Type': body.contentType },
      uploadKey,
      expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
    };
  }

  /** ORG-004: step 2. Checks what actually arrived before it can appear on documents. */
  @Contract(settingsRoutes.confirmLogo)
  async confirmLogo(
    @Tenant() tenant: TenantContext,
    @Input('body') body: { uploadKey: string },
  ): Promise<{ logoUrl: string }> {
    const key = body.uploadKey;
    if (!isOwnUploadKey(tenant.organizationId, key)) {
      throw invalidLogo('This upload does not belong to your organization.');
    }
    const object = await this.storage.head(key);
    if (!object) throw invalidLogo('The upload was not found. Try uploading the file again.');
    if (object.size > LOGO_MAX_BYTES) {
      await this.storage.delete(key);
      throw invalidLogo('Logos can be up to 2 MB.');
    }
    const sniffed = sniffImageType(await this.storage.readPrefix(key, 16));
    if (!sniffed || sniffed !== object.contentType) {
      await this.storage.delete(key);
      throw invalidLogo('The file is not a PNG, JPEG or WebP image.');
    }

    const previous = await withTenant(this.database.db, tenant, async (tx) => {
      const before = await load(tx, tenant.organizationId, true);
      await tx
        .update(organizationSettings)
        .set({ logoKey: key })
        .where(eq(organizationSettings.organizationId, tenant.organizationId));
      await recordAuditEvent(tx, {
        organizationId: tenant.organizationId,
        actor: { type: 'user', userId: tenant.userId },
        action: 'organization.logo_updated',
        entityType: 'organization',
        entityId: tenant.organizationId,
        request: currentRequestContext(),
        metadata: { contentType: sniffed, sizeBytes: object.size },
      });
      const replaced = before.logoKey && before.logoKey !== key ? before.logoKey : null;
      return replaced && !(await logoInUse(tx, tenant.organizationId, replaced)) ? replaced : null;
    });
    if (previous) await this.storage.delete(previous).catch(() => undefined);
    return { logoUrl: await this.storage.presignDownload(key) };
  }

  // ---- Watermark (VIS-010) --------------------------------------------------------------------

  @Contract(settingsRoutes.getWatermark)
  getWatermark(@Tenant() tenant: TenantContext): Promise<WatermarkProfile> {
    return withTenant(this.database.db, tenant, async (tx) => {
      const { logoKey, ...profile } = await loadWatermarkProfile(tx, tenant.organizationId);
      return { ...profile, logoReady: !!logoKey };
    });
  }

  @Contract(settingsRoutes.updateWatermark)
  updateWatermark(
    @Tenant() tenant: TenantContext,
    @Input('body') input: UpdateWatermarkProfileInput,
  ): Promise<WatermarkProfile> {
    return withTenant(this.database.db, tenant, async (tx) => {
      const org = tenant.organizationId;
      // Serialises the first save, when there is no row to lock yet.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('watermark:' || ${org}))`);
      const before = await loadWatermarkProfile(tx, org, true);
      if (before.version !== input.version) {
        throw new ApiError(
          409,
          'version_conflict',
          'Someone else changed this. Reload and try again.',
        );
      }
      const values = {
        position: input.position,
        scalePercent: input.scalePercent,
        opacityPercent: input.opacityPercent,
      };
      if (before.version === 0) {
        await tx.insert(mediaWatermarkProfiles).values({ organizationId: org, ...values });
      } else {
        await tx
          .update(mediaWatermarkProfiles)
          .set({ ...values, version: before.version + 1 })
          .where(eq(mediaWatermarkProfiles.organizationId, org));
      }
      const changes = Object.fromEntries(
        (Object.keys(values) as (keyof typeof values)[])
          .filter((k) => before[k] !== values[k])
          .map((k) => [k, { from: before[k], to: values[k] }]),
      );
      await recordAuditEvent(tx, {
        organizationId: org,
        actor: { type: 'user', userId: tenant.userId },
        action: 'organization.watermark_updated',
        entityType: 'organization',
        entityId: org,
        request: currentRequestContext(),
        metadata: { changes },
      });
      return { ...values, version: before.version + 1, logoReady: !!before.logoKey };
    });
  }

  @Contract(settingsRoutes.removeLogo)
  async removeLogo(@Tenant() tenant: TenantContext): Promise<void> {
    const previous = await withTenant(this.database.db, tenant, async (tx) => {
      const before = await load(tx, tenant.organizationId, true);
      if (!before.logoKey) return null;
      await tx
        .update(organizationSettings)
        .set({ logoKey: null })
        .where(eq(organizationSettings.organizationId, tenant.organizationId));
      await recordAuditEvent(tx, {
        organizationId: tenant.organizationId,
        actor: { type: 'user', userId: tenant.userId },
        action: 'organization.logo_removed',
        entityType: 'organization',
        entityId: tenant.organizationId,
        request: currentRequestContext(),
      });
      return (await logoInUse(tx, tenant.organizationId, before.logoKey)) ? null : before.logoKey;
    });
    if (previous) await this.storage.delete(previous).catch(() => undefined);
  }

  private async present({ logoKey, ...settings }: Settings): Promise<BusinessSettings> {
    return {
      ...settings,
      paymentProvider: this.paymentProvider?.name ?? null,
      logoUrl: logoKey ? await this.storage.presignDownload(logoKey) : null,
    };
  }
}

const invalidLogo = (detail: string) => new ApiError(422, 'invalid_logo', detail);

async function load(tx: Transaction, organizationId: string, forUpdate = false): Promise<Settings> {
  const query = tx
    .select({ organization: organizations, settings: organizationSettings })
    .from(organizationSettings)
    .innerJoin(organizations, eq(organizations.id, organizationSettings.organizationId))
    .where(eq(organizationSettings.organizationId, organizationId));
  const [row] = await (forUpdate ? query.for('update', { of: organizationSettings }) : query);
  if (!row) throw new ApiError(404, 'settings_not_found', 'Settings not found.');
  const { organization: o, settings: s } = row;
  const sequences = await tx
    .select()
    .from(documentSequences)
    .where(eq(documentSequences.organizationId, organizationId));
  const prefixes = {} as BusinessSettings['documentPrefixes'];
  const next = {} as BusinessSettings['nextDocumentNumbers'];
  // A fixed key order: rows come back in storage order, which changes after an update, and the
  // change detection compares serialized values.
  for (const type of DOCUMENT_TYPES) {
    const seq = sequences.find((s) => s.documentType === type);
    if (!seq) continue;
    prefixes[type] = seq.prefix;
    next[type] = formatDocumentNumber(seq.prefix, seq.nextValue, seq.padding);
  }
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
    documentPrefixes: prefixes,
    documentFooter: s.documentFooter ?? null,
    defaultTaxRate: normalizeDecimal(s.defaultTaxRate),
    quoteValidityDays: s.quoteValidityDays,
    invoiceDueDays: s.invoiceDueDays,
    depositPolicy: s.depositPolicy,
    onlinePayments: s.onlinePayments,
    refundApprovalThreshold:
      s.refundApprovalThreshold === null ? null : normalizeDecimal(s.refundApprovalThreshold),
    quoteApprovalThreshold:
      s.quoteApprovalThreshold === null ? null : normalizeDecimal(s.quoteApprovalThreshold),
    nextDocumentNumbers: next,
    logoKey: s.logoKey ?? null,
    version: s.version,
    updatedAt: s.updatedAt.toISOString(),
  };
}

const UNAUDITED = new Set([
  'organization',
  'version',
  'updatedAt',
  'nextDocumentNumbers',
  'logoKey',
]);

/** Names of changed settings, e.g. ["organization.timezone", "businessHours"]. Values are not copied. */
function changedFields(before: Settings, after: Settings): string[] {
  const changed: string[] = [];
  for (const key of Object.keys(before.organization) as (keyof Settings['organization'])[]) {
    if (before.organization[key] !== after.organization[key]) changed.push(`organization.${key}`);
  }
  for (const key of Object.keys(before) as (keyof Settings)[]) {
    if (UNAUDITED.has(key)) continue;
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) changed.push(key);
  }
  return changed;
}
