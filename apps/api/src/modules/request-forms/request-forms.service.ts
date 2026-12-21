import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateRequestFormInput,
  PublicRequestForm,
  PublicRequestSubmission,
  RequestForm,
  UpdateRequestFormInput,
} from '@fsm/contracts';
import {
  allocateDocumentNumber,
  and,
  asc,
  branches,
  customers,
  eq,
  or,
  organizations,
  organizationSettings,
  queueNotification,
  staffWithPermission,
  recordAuditEvent,
  requestForms,
  requests,
  serviceCategories,
  serviceLocations,
  sql,
  withTenant,
  type DatabaseHandle,
  type Transaction,
} from '@fsm/database';
import { ApiError, RequestValidationError } from '../../common/api-error.js';
import { organizationFormatter } from '../../common/display-format.js';
import { emailPreferencesUrl } from '../../common/email-preferences-token.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { APP_CONFIG, type AppConfig } from '../../config.js';
import { DATABASE } from '../../database/database.module.js';
import { RateLimiter } from '../../rate-limit/rate-limiter.js';
import { ObjectStorage, STORAGE } from '../../storage/storage.js';
import { displayNameOf, phoneDigitsOf } from '../customers/customer-rules.js';

type FormRow = typeof requestForms.$inferSelect;

const notFound = () =>
  new ApiError(404, 'request_form_not_found', 'This request form is not available.');
const newToken = () => randomBytes(24).toString('base64url');

/** Splits "Ana María López" into first "Ana María" and last "López". */
export function splitName(name: string): { firstName: string; lastName: string | null } {
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return { firstName: parts[0]!, lastName: null };
  return { firstName: parts.slice(0, -1).join(' '), lastName: parts.at(-1)! };
}

/** REQ-004: public request intake, and its management by the organization. */
@Injectable()
export class RequestFormsService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(STORAGE) private readonly storage: ObjectStorage,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  // ---- Management ----------------------------------------------------------------------------

  list(tenant: TenantContext) {
    return withTenant(this.database.db, tenant, async (tx) => {
      const rows = await tx
        .select()
        .from(requestForms)
        .where(eq(requestForms.organizationId, tenant.organizationId))
        .orderBy(asc(requestForms.createdAt));
      return { data: rows.map(present) };
    });
  }

  private async requireCategory(
    tx: Transaction,
    tenant: TenantContext,
    id: string | null | undefined,
  ) {
    if (!id) return;
    const [row] = await tx
      .select({ status: serviceCategories.status })
      .from(serviceCategories)
      .where(
        and(
          eq(serviceCategories.organizationId, tenant.organizationId),
          eq(serviceCategories.id, id),
        ),
      );
    if (!row || row.status !== 'active') {
      throw new RequestValidationError([
        {
          path: 'body.serviceCategoryId',
          code: 'invalid_category',
          message: 'Choose an active category',
        },
      ]);
    }
  }

  create(tenant: TenantContext, input: CreateRequestFormInput): Promise<RequestForm> {
    return withTenant(this.database.db, tenant, async (tx) => {
      await this.requireCategory(tx, tenant, input.serviceCategoryId);
      const [row] = await tx
        .insert(requestForms)
        .values({ organizationId: tenant.organizationId, token: newToken(), ...input })
        .returning();
      await this.audit(tx, tenant, 'request_form.created', row!.id);
      return present(row!);
    });
  }

  update(tenant: TenantContext, id: string, input: UpdateRequestFormInput): Promise<RequestForm> {
    return withTenant(this.database.db, tenant, async (tx) => {
      const { version, rotateToken, ...changes } = input;
      await this.requireCategory(tx, tenant, changes.serviceCategoryId);
      const [row] = await tx
        .update(requestForms)
        .set({
          ...changes,
          ...(rotateToken ? { token: newToken() } : {}),
          version: sql`${requestForms.version} + 1`,
        })
        .where(
          and(
            eq(requestForms.organizationId, tenant.organizationId),
            eq(requestForms.id, id),
            eq(requestForms.version, version),
          ),
        )
        .returning();
      if (!row) {
        const [exists] = await tx
          .select({ id: requestForms.id })
          .from(requestForms)
          .where(
            and(eq(requestForms.organizationId, tenant.organizationId), eq(requestForms.id, id)),
          );
        if (!exists) throw notFound();
        throw new ApiError(
          409,
          'edit_conflict',
          'Someone else changed this form. Reload to see it.',
        );
      }
      await this.audit(
        tx,
        tenant,
        rotateToken ? 'request_form.token_rotated' : 'request_form.updated',
        id,
        {
          changed: Object.keys(changes),
        },
      );
      return present(row);
    });
  }

  private audit(
    tx: Transaction,
    tenant: TenantContext,
    action: string,
    id: string,
    metadata: Record<string, unknown> = {},
  ) {
    return recordAuditEvent(tx, {
      organizationId: tenant.organizationId,
      actor: { type: 'user', userId: tenant.userId },
      action,
      entityType: 'request_form',
      entityId: id,
      request: currentRequestContext(),
      metadata,
    });
  }

  // ---- Public --------------------------------------------------------------------------------

  /** Resolves an enabled form's organization without tenant context (SECURITY DEFINER lookup). */
  private async organizationFor(token: string): Promise<string> {
    const result = await this.database.db.execute<{ id: string | null }>(
      sql`select request_form_organization_id(${token}) as id`,
    );
    const id = result.rows[0]?.id;
    if (!id) throw notFound();
    return id;
  }

  async publicForm(token: string): Promise<PublicRequestForm> {
    const organizationId = await this.organizationFor(token);
    const row = await withTenant(this.database.db, { organizationId }, async (tx) => {
      const [r] = await tx
        .select({
          organizationName: organizations.displayName,
          introText: requestForms.introText,
          logoKey: organizationSettings.logoKey,
        })
        .from(requestForms)
        .innerJoin(organizations, eq(organizations.id, requestForms.organizationId))
        .innerJoin(
          organizationSettings,
          eq(organizationSettings.organizationId, requestForms.organizationId),
        )
        .where(eq(requestForms.token, token));
      return r;
    });
    if (!row) throw notFound();
    return {
      organizationName: row.organizationName,
      introText: row.introText,
      logoUrl: row.logoKey ? await this.storage.presignDownload(row.logoKey) : null,
    };
  }

  async submit(token: string, input: PublicRequestSubmission): Promise<{ received: true }> {
    const organizationId = await this.organizationFor(token);
    const ip = currentRequestContext()?.ipAddress ?? 'unknown';
    const limited = await this.limiter.hit(
      `public-form:${token}:${ip}`,
      this.config.publicFormRateLimit,
      600,
    );
    if (!limited.allowed) {
      throw new ApiError(
        429,
        'rate_limited',
        'Too many requests from this connection. Try again later.',
        {
          retryAfterSeconds: limited.retryAfter,
        },
      );
    }
    // Honeypot filled in: answer like a success so the bot learns nothing, store nothing.
    if (input.website) return { received: true };

    await withTenant(this.database.db, { organizationId }, async (tx) => {
      const [form] = await tx.select().from(requestForms).where(eq(requestForms.token, token));
      if (!form || !form.enabled) throw notFound();
      const [org] = await tx
        .select({ countryCode: organizations.countryCode, timezone: organizations.timezone })
        .from(organizations)
        .where(eq(organizations.id, organizationId));
      const [branch] = await tx
        .select({ id: branches.id })
        .from(branches)
        .where(and(eq(branches.organizationId, organizationId), eq(branches.isDefault, true)));

      // REQ-003 spirit: reuse a matching active customer rather than duplicating records.
      const phoneDigits = phoneDigitsOf(input.phone);
      const [match] = await tx
        .select({
          id: customers.id,
          serviceEmails: customers.serviceEmails,
          branchId: customers.branchId,
        })
        .from(customers)
        .where(
          and(
            eq(customers.organizationId, organizationId),
            eq(customers.status, 'active'),
            or(
              eq(customers.email, input.email),
              phoneDigits ? eq(customers.phoneDigits, phoneDigits) : undefined,
            ),
          ),
        )
        .orderBy(asc(customers.createdAt))
        .limit(1);
      let customerId = match?.id;
      let customerCreated = false;
      // CUS-004 / CRM-005: an unticked box is the visitor's own opt-out, recorded as such. A
      // ticked box (the default) never turns back on emails someone stopped before.
      const optOut = input.serviceEmails
        ? {}
        : {
            serviceEmails: false,
            serviceEmailsSource: 'request_form' as const,
            serviceEmailsChangedAt: new Date(),
            serviceEmailsChangedByUserId: null,
          };
      if (match && match.serviceEmails && !input.serviceEmails) {
        await tx
          .update(customers)
          .set({ ...optOut, version: sql`${customers.version} + 1` })
          .where(and(eq(customers.organizationId, organizationId), eq(customers.id, match.id)));
      }
      if (!customerId) {
        const names = splitName(input.name);
        const [created] = await tx
          .insert(customers)
          .values({
            organizationId,
            branchId: branch!.id,
            customerType: 'individual',
            displayName: displayNameOf({ customerType: 'individual', ...names }),
            ...names,
            email: input.email,
            phone: input.phone || null,
            phoneDigits,
            tags: ['web-lead'],
            ...optOut,
          })
          .returning({ id: customers.id });
        customerId = created!.id;
        customerCreated = true;
      }

      const [existingLocation] = await tx
        .select({ id: serviceLocations.id })
        .from(serviceLocations)
        .where(
          and(
            eq(serviceLocations.organizationId, organizationId),
            eq(serviceLocations.customerId, customerId),
            eq(serviceLocations.status, 'active'),
            sql`lower(${serviceLocations.line1}) = lower(${input.addressLine1})`,
            sql`lower(${serviceLocations.city}) = lower(${input.city})`,
          ),
        )
        .limit(1);
      let locationId = existingLocation?.id;
      if (!locationId) {
        const [location] = await tx
          .insert(serviceLocations)
          .values({
            organizationId,
            customerId,
            line1: input.addressLine1,
            city: input.city,
            postalCode: input.postalCode || null,
            countryCode: org!.countryCode,
            timezone: org!.timezone,
          })
          .returning({ id: serviceLocations.id });
        locationId = location!.id;
      }

      const number = await allocateDocumentNumber(tx, organizationId, 'request');
      const firstLine = input.description.split('\n')[0]!.trim();
      const [request] = await tx
        .insert(requests)
        .values({
          organizationId,
          // ORG-005: a returning customer's request joins their own branch.
          branchId: match?.branchId ?? branch!.id,
          number,
          customerId,
          serviceLocationId: locationId,
          serviceCategoryId: form.serviceCategoryId,
          title: firstLine.length > 80 ? `${firstLine.slice(0, 77)}…` : firstLine,
          description: input.description,
          source: 'public_form',
          preferredDate: input.preferredDate,
          preferredWindow: input.preferredWindow,
        })
        .returning({ id: requests.id });
      await this.acknowledge(tx, organizationId, {
        requestId: request!.id,
        number,
        title: firstLine.length > 80 ? `${firstLine.slice(0, 77)}…` : firstLine,
        customerId,
        input,
      });
      await this.alertOffice(tx, organizationId, {
        requestId: request!.id,
        number,
        title: firstLine.length > 80 ? `${firstLine.slice(0, 77)}…` : firstLine,
        input,
      });
      await recordAuditEvent(tx, {
        organizationId,
        actor: { type: 'system' },
        action: 'request.created',
        entityType: 'request',
        entityId: request!.id,
        request: currentRequestContext(),
        metadata: {
          customerId,
          number,
          source: 'public_form',
          formId: form.id,
          customerCreated,
          serviceEmails: input.serviceEmails,
        },
      });
    });
    return { received: true };
  }

  /**
   * NOT-001: tells the people who handle requests that one arrived from the web form, unless
   * they turned "New web requests" off under My notifications.
   */
  private async alertOffice(
    tx: Transaction,
    organizationId: string,
    r: { requestId: string; number: string; title: string; input: PublicRequestSubmission },
  ) {
    const staff = await staffWithPermission(tx, organizationId, 'request.update');
    if (staff.length === 0) return;
    const [org] = await tx
      .select({ name: organizations.displayName })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    const requestUrl = `${this.config.publicUrl.replace(/\/$/, '')}/app/requests/${r.requestId}`;
    for (const person of staff) {
      await queueNotification(tx, {
        organizationId,
        template: 'new_request',
        category: 'new_requests',
        eventType: 'request.received_email_requested',
        aggregateType: 'request',
        aggregateId: r.requestId,
        recipient: { email: person.email, userId: person.userId },
        entity: { type: 'request', id: r.requestId },
        inApp: {
          headline: `New request ${r.number} from ${r.input.name.trim()}.`,
          path: `/app/requests/${r.requestId}`,
        },
        payload: {
          organizationDisplayName: org!.name,
          recipientName: person.name,
          requestNumber: r.number,
          title: r.title,
          customerName: r.input.name.trim(),
          customerEmail: r.input.email,
          customerPhone: r.input.phone,
          requestUrl,
        },
      });
    }
  }

  /**
   * REQ-006: a receipt to the address the customer typed, queued in the same transaction as the
   * request so it goes once, after commit. A customer who turned service emails off, or an
   * organization that turned receipts off, gets a suppressed entry in the delivery log instead.
   */
  private async acknowledge(
    tx: Transaction,
    organizationId: string,
    r: {
      requestId: string;
      number: string;
      title: string;
      customerId: string;
      input: PublicRequestSubmission;
    },
  ) {
    const [settings] = await tx
      .select({
        name: organizations.displayName,
        enabled: organizationSettings.customerRequestEmails,
      })
      .from(organizations)
      .innerJoin(organizationSettings, eq(organizationSettings.organizationId, organizations.id))
      .where(eq(organizations.id, organizationId));
    const format = await organizationFormatter(tx, organizationId);
    await queueNotification(tx, {
      organizationId,
      template: 'request_acknowledgement',
      eventType: 'request.acknowledgement_requested',
      aggregateType: 'request',
      aggregateId: r.requestId,
      recipient: { email: r.input.email, customerId: r.customerId },
      customerConsent: true,
      disabledByOrganization: !settings!.enabled,
      entity: { type: 'request', id: r.requestId },
      payload: {
        organizationDisplayName: settings!.name,
        customerName: r.input.name.trim(),
        requestNumber: r.number,
        title: r.title,
        preferredDate: r.input.preferredDate ? format.day(r.input.preferredDate, 'full') : null,
        preferredWindow: WINDOW_WORDS[r.input.preferredWindow],
        preferencesUrl: emailPreferencesUrl(
          this.config.publicUrl,
          this.config.authSecret,
          organizationId,
          r.customerId,
        ),
      },
    });
  }
}

const WINDOW_WORDS: Record<PublicRequestSubmission['preferredWindow'], string | null> = {
  any: null,
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
};

function present(row: FormRow): RequestForm {
  return {
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    token: row.token,
    serviceCategoryId: row.serviceCategoryId,
    introText: row.introText,
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
  };
}
