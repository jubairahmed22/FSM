import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateContactInput,
  CreateCustomerInput,
  CreateLocationInput,
  Customer,
  CustomerContact,
  CustomerImportInput,
  CustomerImportPreviewInput,
  CustomerImportPreviewResult,
  CustomerImportPreviewRow,
  CustomerImportResult,
  CustomerListQuery,
  CustomerSummary,
  DuplicateQuery,
  ServiceLocation,
  TimelineEntry,
  UpdateContactInput,
  UpdateCustomerInput,
  UpdateLocationInput,
  PublicEmailPreferences,
} from '@fsm/contracts';
import {
  and,
  asc,
  auditEvents,
  branches,
  customerContacts,
  customerNotes,
  customers,
  desc,
  enqueueOutboxEvent,
  eq,
  inArray,
  ne,
  notificationMessages,
  or,
  organizations,
  recordAuditEvent,
  serviceLocations,
  sql,
  users,
  withTenant,
  type DatabaseHandle,
  type SQL,
  type Transaction,
} from '@fsm/database';
import { branchForNewCustomer } from '../branches/branch-scope.js';
import { ApiError, RequestValidationError } from '../../common/api-error.js';
import { readEmailPreferencesToken } from '../../common/email-preferences-token.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { eventEntry, timelineEventColumns } from '../../common/timeline.js';
import { APP_CONFIG, type AppConfig } from '../../config.js';
import { resolveCustomFields } from '../custom-fields/custom-fields.service.js';
import { DATABASE } from '../../database/database.module.js';
import {
  decodeCursor,
  displayNameOf,
  encodeCursor,
  likeEscape,
  phoneDigitsOf,
  toCsv,
} from './customer-rules.js';
import { parseImportRow } from './customer-import.js';

const EXPORT_LIMIT = 10_000;

type CustomerRow = typeof customers.$inferSelect;
type LocationRow = typeof serviceLocations.$inferSelect;
type ContactRow = typeof customerContacts.$inferSelect;

const notFound = () => new ApiError(404, 'customer_not_found', 'Customer not found.');

/**
 * PRD 5.2: with `customer.read_assigned` instead of `customer.read` (technicians), only customers
 * of a job the caller is assigned to are visible. Others read as not found, so ids leak nothing.
 */
async function assertCustomerVisible(tx: Transaction, tenant: TenantContext, customerId: string) {
  if (tenant.permissions.has('customer.read')) return;
  if (tenant.permissions.has('customer.read_assigned')) {
    const { rows } = await tx.execute(sql`select 1 from jobs j
      join job_visits v on v.organization_id = j.organization_id and v.job_id = j.id
      join visit_assignments a on a.organization_id = v.organization_id and a.visit_id = v.id
      where j.customer_id = ${customerId} and a.user_id = ${tenant.userId}
        and a.status <> 'removed' limit 1`);
    if (rows.length > 0) return;
  }
  throw notFound();
}

type NotificationTemplate = (typeof notificationMessages.$inferSelect)['template'];

/**
 * CRM-003: the permission each timeline entry needs. Events follow the record they are about and
 * emails the record they were sent for; anything not listed stays off the timeline.
 */
const EVENT_ACCESS: Record<string, string> = {
  customer: 'customer.read',
  customer_contact: 'customer.read',
  service_location: 'customer.read',
  request: 'request.read',
  quote: 'quote.read',
  job: 'job.read',
  project: 'project.read',
  invoice: 'invoice.read',
};
const MESSAGE_ACCESS: Partial<Record<NotificationTemplate, string>> = {
  quote: 'quote.read',
  invoice: 'invoice.read',
  visit_customer: 'job.read',
  review_request: 'job.read',
};

const readable = (access: Record<string, string | undefined>, tenant: TenantContext) =>
  Object.keys(access).filter((key) => tenant.permissions.has(access[key]!));

@Injectable()
export class CustomersService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  // ---- The customer's own email preferences (CRM-005) ----------------------------------------

  /** Reads the customer behind a preferences link; a bad or foreign token is simply not found. */
  publicEmailPreferences(token: string): Promise<PublicEmailPreferences> {
    const ref = this.preferencesRef(token);
    return withTenant(this.database.db, { organizationId: ref.organizationId }, (tx) =>
      this.preferencesOf(tx, ref),
    );
  }

  /**
   * The customer turns service emails off or on. Recorded with source `customer_link` and the
   * time, and audited as the customer acting through the link; a repeat is a no-op.
   */
  updatePublicEmailPreferences(
    token: string,
    serviceEmails: boolean,
  ): Promise<PublicEmailPreferences> {
    const ref = this.preferencesRef(token);
    return withTenant(this.database.db, { organizationId: ref.organizationId }, async (tx) => {
      const current = await this.preferencesOf(tx, ref);
      if (current.serviceEmails === serviceEmails) return current;
      await tx
        .update(customers)
        .set({
          serviceEmails,
          serviceEmailsSource: 'customer_link',
          serviceEmailsChangedAt: new Date(),
          serviceEmailsChangedByUserId: null,
          version: sql`${customers.version} + 1`,
        })
        .where(
          and(eq(customers.organizationId, ref.organizationId), eq(customers.id, ref.customerId)),
        );
      await recordAuditEvent(tx, {
        organizationId: ref.organizationId,
        actor: { type: 'system' },
        action: 'customer.email_preferences_updated',
        entityType: 'customer',
        entityId: ref.customerId,
        request: currentRequestContext(),
        metadata: { source: 'customer_link', serviceEmails },
      });
      return { ...current, serviceEmails };
    });
  }

  private preferencesRef(token: string) {
    const ref = readEmailPreferencesToken(this.config.authSecret, token);
    if (!ref) throw notFound();
    return ref;
  }

  private async preferencesOf(
    tx: Transaction,
    ref: { organizationId: string; customerId: string },
  ): Promise<PublicEmailPreferences> {
    const [row] = await tx
      .select({
        serviceEmails: customers.serviceEmails,
        organizationName: organizations.displayName,
      })
      .from(customers)
      .innerJoin(organizations, eq(organizations.id, customers.organizationId))
      .where(
        and(eq(customers.organizationId, ref.organizationId), eq(customers.id, ref.customerId)),
      );
    if (!row) throw notFound();
    return row;
  }

  private tx<T>(tenant: TenantContext, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(this.database.db, tenant, fn);
  }

  private audit(
    tx: Transaction,
    tenant: TenantContext,
    action: string,
    entity: { type: string; id: string },
    metadata: Record<string, unknown> = {},
  ) {
    return recordAuditEvent(tx, {
      organizationId: tenant.organizationId,
      actor: { type: 'user', userId: tenant.userId },
      action,
      entityType: entity.type,
      entityId: entity.id,
      request: currentRequestContext(),
      metadata,
    });
  }

  // ---- Listing -------------------------------------------------------------------------------

  private filters(tenant: TenantContext, query: Omit<CustomerListQuery, 'limit' | 'cursor'>) {
    const conditions: (SQL | undefined)[] = [eq(customers.organizationId, tenant.organizationId)];
    if (query.status !== 'all') conditions.push(eq(customers.status, query.status));
    if (query.type) conditions.push(eq(customers.customerType, query.type));
    if (query.tag) conditions.push(sql`${customers.tags} @> array[${query.tag}]::text[]`);
    if (query.q) {
      const pattern = `%${likeEscape(query.q)}%`;
      const digits = query.q.replace(/\D/g, '');
      // Same expression as customers_search_trgm_idx so the index is used.
      const haystack = sql`(${customers.displayName} || ' ' || coalesce(${customers.email}::text, '') || ' ' || coalesce(${customers.phoneDigits}, ''))`;
      conditions.push(
        or(
          sql`${haystack} ilike ${pattern}`,
          digits.length >= 3 ? sql`${customers.phoneDigits} like ${`%${digits}%`}` : undefined,
        ),
      );
    }
    return conditions;
  }

  private summarySelect(tx: Transaction) {
    return tx
      .select({
        id: customers.id,
        customerType: customers.customerType,
        displayName: customers.displayName,
        email: customers.email,
        phone: customers.phone,
        tags: customers.tags,
        status: customers.status,
        createdAt: customers.createdAt,
        primaryCity: sql<string | null>`(
          select l.city from ${serviceLocations} l
          where l.customer_id = "customers"."id" and l.status = 'active'
          order by l.created_at, l.id limit 1)`,
      })
      .from(customers)
      .$dynamic();
  }

  list(tenant: TenantContext, query: CustomerListQuery) {
    return this.tx(tenant, async (tx) => {
      const conditions = this.filters(tenant, query);
      const byName = query.sort === 'name' || query.sort === '-name';
      const descending = query.sort.startsWith('-');
      const key = byName ? customers.displayName : customers.createdAt;
      if (query.cursor) {
        const cursor = decodeCursor(query.cursor);
        if (!cursor) {
          throw new RequestValidationError([
            { path: 'query.cursor', code: 'invalid_cursor', message: 'Invalid cursor' },
          ]);
        }
        const value = byName ? cursor.k : new Date(cursor.k);
        conditions.push(
          descending
            ? sql`(${key}, ${customers.id}) < (${value}, ${cursor.id})`
            : sql`(${key}, ${customers.id}) > (${value}, ${cursor.id})`,
        );
      }
      const order = descending ? [desc(key), desc(customers.id)] : [asc(key), asc(customers.id)];
      const rows = await this.summarySelect(tx)
        .where(and(...conditions))
        .orderBy(...order)
        .limit(query.limit + 1);
      const page = rows.slice(0, query.limit);
      const last = page.at(-1);
      return {
        data: page.map(toSummary),
        nextCursor:
          rows.length > query.limit && last
            ? encodeCursor({
                k: byName ? last.displayName : last.createdAt.toISOString(),
                id: last.id,
              })
            : null,
      };
    });
  }

  /** CRM-004: CSV of every matching customer (up to 10,000), audited with the filters used. */
  export(tenant: TenantContext, query: Omit<CustomerListQuery, 'limit' | 'cursor'>) {
    if (!tenant.permissions.has('customer.read')) {
      throw new ApiError(403, 'forbidden', 'You do not have permission to view customers.');
    }
    return this.tx(tenant, async (tx) => {
      const rows = await tx
        .select({
          id: customers.id,
          customerType: customers.customerType,
          displayName: customers.displayName,
          firstName: customers.firstName,
          lastName: customers.lastName,
          companyName: customers.companyName,
          email: customers.email,
          phone: customers.phone,
          tags: customers.tags,
          status: customers.status,
          createdAt: customers.createdAt,
        })
        .from(customers)
        .where(and(...this.filters(tenant, query)))
        .orderBy(asc(customers.displayName), asc(customers.id))
        .limit(EXPORT_LIMIT);
      await this.audit(
        tx,
        tenant,
        'customer.exported',
        {
          type: 'organization',
          id: tenant.organizationId,
        },
        { filters: query, rowCount: rows.length },
      );
      const csv = toCsv(
        [
          'id',
          'type',
          'display_name',
          'first_name',
          'last_name',
          'company_name',
          'email',
          'phone',
          'tags',
          'status',
          'created_at',
        ],
        rows.map((r) => [
          r.id,
          r.customerType,
          r.displayName,
          r.firstName,
          r.lastName,
          r.companyName,
          r.email,
          r.phone,
          r.tags.join(' '),
          r.status,
          r.createdAt.toISOString(),
        ]),
      );
      return { filename: `customers-${new Date().toISOString().slice(0, 10)}.csv`, body: csv };
    });
  }

  duplicates(tenant: TenantContext, query: DuplicateQuery) {
    return this.tx(tenant, async (tx) => ({
      data: (
        await this.findDuplicates(tx, {
          email: query.email?.toLowerCase() || null,
          phoneDigits: phoneDigitsOf(query.phone),
          excludeId: query.excludeId,
        })
      ).map(toSummary),
    }));
  }

  private async findDuplicates(
    tx: Transaction,
    match: { email: string | null; phoneDigits: string | null; excludeId?: string },
  ) {
    const clauses = [
      match.email ? eq(customers.email, match.email) : undefined,
      match.phoneDigits ? eq(customers.phoneDigits, match.phoneDigits) : undefined,
    ].filter(Boolean);
    if (clauses.length === 0) return [];
    return this.summarySelect(tx)
      .where(
        and(
          eq(customers.status, 'active'),
          or(...clauses),
          match.excludeId ? ne(customers.id, match.excludeId) : undefined,
        ),
      )
      .orderBy(asc(customers.displayName))
      .limit(10);
  }

  /** Throws 409 `possible_duplicate` unless the caller deliberately overrides with a reason. */
  private async checkDuplicates(
    tx: Transaction,
    match: { email: string | null; phoneDigits: string | null; excludeId?: string },
    override: { reason: string } | undefined,
  ) {
    const duplicates = await this.findDuplicates(tx, match);
    if (duplicates.length > 0 && !override) {
      throw new ApiError(
        409,
        'possible_duplicate',
        'A customer with this email or phone already exists. Open it, or confirm this is a different customer.',
        { duplicates: duplicates.map(toSummary) },
      );
    }
    return duplicates.length > 0 && override
      ? { reason: override.reason, matchedCustomerIds: duplicates.map((d) => d.id) }
      : undefined;
  }

  // ---- Customers -----------------------------------------------------------------------------

  create(tenant: TenantContext, input: CreateCustomerInput): Promise<Customer> {
    return this.tx(tenant, async (tx) => this.load(tx, await this.createIn(tx, tenant, input)));
  }

  /** Inserts the customer (and optional first location), audits it and queues the event. */
  private async createIn(
    tx: Transaction,
    tenant: TenantContext,
    input: Omit<CreateCustomerInput, 'customFields'> & {
      customFields?: CreateCustomerInput['customFields'];
    },
    auditExtra: Record<string, unknown> = {},
  ): Promise<string> {
    {
      // CRM-006: imported rows start without custom values; the office form must fill required ones.
      const customFields =
        auditExtra.source === 'csv_import'
          ? {}
          : await resolveCustomFields(
              tx,
              tenant.organizationId,
              'customer',
              {},
              input.customFields,
              'create',
            );
      const phoneDigits = phoneDigitsOf(input.phone);
      const duplicateOverride = await this.checkDuplicates(
        tx,
        { email: input.email, phoneDigits },
        input.duplicateOverride,
      );
      const branchId = await branchForNewCustomer(tx, tenant.organizationId, input.branchId);
      const names = namesFor(input);
      const [created] = await tx
        .insert(customers)
        .values({
          organizationId: tenant.organizationId,
          branchId,
          customerType: input.customerType,
          ...names,
          displayName: displayNameOf({ customerType: input.customerType, ...names }),
          email: input.email,
          phone: input.phone,
          phoneDigits,
          tags: input.tags,
          internalNotes: input.internalNotes,
          serviceEmails: input.serviceEmails,
          customFields,
          // CRM-005: an opt-out given at creation is recorded with where it came from.
          ...(input.serviceEmails
            ? {}
            : {
                serviceEmailsSource:
                  auditExtra.source === 'csv_import' ? ('import' as const) : ('staff' as const),
                serviceEmailsChangedAt: new Date(),
                serviceEmailsChangedByUserId: tenant.userId,
              }),
          createdByUserId: tenant.userId,
        })
        .returning({ id: customers.id });
      const customerId = created!.id;
      if (input.location) await this.insertLocation(tx, tenant, customerId, input.location);

      await this.audit(
        tx,
        tenant,
        'customer.created',
        { type: 'customer', id: customerId },
        {
          customerType: input.customerType,
          ...(duplicateOverride ? { duplicateOverride } : {}),
          ...auditExtra,
        },
      );
      await enqueueOutboxEvent(tx, {
        organizationId: tenant.organizationId,
        eventType: 'customer.created',
        aggregateType: 'customer',
        aggregateId: customerId,
        payload: {},
      });
      return customerId;
    }
  }

  // ---- Import (PRD 19.3) ---------------------------------------------------------------------

  private async importDefaults(tx: Transaction, tenant: TenantContext) {
    const [org] = await tx
      .select({ countryCode: organizations.countryCode })
      .from(organizations)
      .where(eq(organizations.id, tenant.organizationId));
    return { countryCode: org!.countryCode };
  }

  /** Validates every row and flags duplicates against existing customers and earlier rows. */
  importPreview(
    tenant: TenantContext,
    input: CustomerImportPreviewInput,
  ): Promise<CustomerImportPreviewResult> {
    return this.tx(tenant, async (tx) => {
      const defaults = await this.importDefaults(tx, tenant);
      const seenEmail = new Map<string, number>();
      const seenPhone = new Map<string, number>();
      const rows: CustomerImportPreviewRow[] = [];
      for (const [i, raw] of input.rows.entries()) {
        const row = i + 1;
        const parsed = parseImportRow(raw, defaults);
        if (!parsed.ok) {
          rows.push({
            row,
            status: 'invalid',
            displayName: null,
            errors: parsed.errors,
            matches: [],
            duplicateOfRow: null,
          });
          continue;
        }
        const { input: customer } = parsed;
        const phoneDigits = phoneDigitsOf(customer.phone);
        const matches = (await this.findDuplicates(tx, { email: customer.email, phoneDigits })).map(
          toSummary,
        );
        const duplicateOfRow =
          (customer.email ? seenEmail.get(customer.email) : undefined) ??
          (phoneDigits ? seenPhone.get(phoneDigits) : undefined) ??
          null;
        if (customer.email && !seenEmail.has(customer.email)) seenEmail.set(customer.email, row);
        if (phoneDigits && !seenPhone.has(phoneDigits)) seenPhone.set(phoneDigits, row);
        rows.push({
          row,
          status: matches.length > 0 || duplicateOfRow !== null ? 'duplicate' : 'ready',
          displayName: displayNameOf({
            customerType: customer.customerType,
            ...namesFor(customer),
          }),
          errors: [],
          matches,
          duplicateOfRow,
        });
      }
      const count = (status: CustomerImportPreviewRow['status']) =>
        rows.filter((r) => r.status === status).length;
      return {
        rows,
        counts: { ready: count('ready'), invalid: count('invalid'), duplicate: count('duplicate') },
      };
    });
  }

  /**
   * Creates each valid row in its own savepoint, so one failure never undoes the others. Rows
   * that match an existing customer (including one created earlier in this import) are skipped
   * unless listed in `createDuplicates`, which records the override like the form does.
   */
  import(tenant: TenantContext, input: CustomerImportInput): Promise<CustomerImportResult> {
    return this.tx(tenant, async (tx) => {
      const defaults = await this.importDefaults(tx, tenant);
      const importId = randomUUID();
      const allowDuplicates = new Set(input.createDuplicates);
      const result: CustomerImportResult = { importId, created: [], skipped: [], failed: [] };
      for (const [i, raw] of input.rows.entries()) {
        const row = i + 1;
        const parsed = parseImportRow(raw, defaults);
        if (!parsed.ok) {
          result.failed.push({ row, errors: parsed.errors });
          continue;
        }
        const customer = parsed.input;
        const matches = await this.findDuplicates(tx, {
          email: customer.email,
          phoneDigits: phoneDigitsOf(customer.phone),
        });
        if (matches.length > 0 && !allowDuplicates.has(row)) {
          result.skipped.push({ row, matchedCustomerIds: matches.map((m) => m.id) });
          continue;
        }
        try {
          const customerId = await tx.transaction((sp) =>
            this.createIn(
              sp,
              tenant,
              {
                ...customer,
                ...(matches.length > 0
                  ? {
                      duplicateOverride: {
                        reason: 'Confirmed as a different customer in the import preview',
                      },
                    }
                  : {}),
              },
              { source: 'csv_import', importId, importRow: row },
            ),
          );
          result.created.push({
            row,
            customerId,
            displayName: displayNameOf({
              customerType: customer.customerType,
              ...namesFor(customer),
            }),
          });
        } catch (error) {
          if (!(error instanceof ApiError)) throw error;
          result.failed.push({
            row,
            errors: [{ field: 'row', message: error.detail ?? error.code }],
          });
        }
      }
      await this.audit(
        tx,
        tenant,
        'customer.imported',
        { type: 'organization', id: tenant.organizationId },
        {
          importId,
          rows: input.rows.length,
          created: result.created.length,
          skipped: result.skipped.length,
          failed: result.failed.length,
        },
      );
      return result;
    });
  }

  get(tenant: TenantContext, customerId: string): Promise<Customer> {
    return this.tx(tenant, async (tx) => {
      await assertCustomerVisible(tx, tenant, customerId);
      return this.load(tx, customerId);
    });
  }

  update(tenant: TenantContext, customerId: string, input: UpdateCustomerInput): Promise<Customer> {
    return this.tx(tenant, async (tx) => {
      const current = await this.lockCustomer(tx, customerId);
      if (current.version !== input.version) throw staleVersion();
      const { version: _v, duplicateOverride, customFields: customInput, ...patch } = input;
      const merged = {
        customerType: patch.customerType ?? current.customerType,
        firstName: patch.firstName !== undefined ? patch.firstName : current.firstName,
        lastName: patch.lastName !== undefined ? patch.lastName : current.lastName,
        companyName: patch.companyName !== undefined ? patch.companyName : current.companyName,
      };
      const names = namesFor(merged);
      const displayName = displayNameOf({ customerType: merged.customerType, ...names });
      if (!displayName) {
        throw new RequestValidationError([
          {
            path: merged.customerType === 'business' ? 'body.companyName' : 'body.firstName',
            code: 'custom',
            message: 'Enter a company name for a business, or a first or last name for a person',
          },
        ]);
      }
      const email = patch.email !== undefined ? patch.email : current.email;
      const phone = patch.phone !== undefined ? patch.phone : current.phone;
      const phoneDigits = phoneDigitsOf(phone);
      const contactChanged = email !== current.email || phoneDigits !== current.phoneDigits;
      const override = contactChanged
        ? await this.checkDuplicates(
            tx,
            {
              email: email !== current.email ? email : null,
              phoneDigits: phoneDigits !== current.phoneDigits ? phoneDigits : null,
              excludeId: customerId,
            },
            duplicateOverride,
          )
        : undefined;

      const next = {
        customerType: merged.customerType,
        ...names,
        displayName,
        email,
        phone,
        phoneDigits,
        tags: patch.tags ?? current.tags,
        internalNotes: patch.internalNotes ?? current.internalNotes,
        serviceEmails: patch.serviceEmails ?? current.serviceEmails,
        customFields: await resolveCustomFields(
          tx,
          tenant.organizationId,
          'customer',
          current.customFields,
          customInput,
          'update',
        ),
      };
      const changed = (Object.keys(next) as (keyof typeof next)[]).filter(
        (k) => k !== 'phoneDigits' && JSON.stringify(next[k]) !== JSON.stringify(current[k]),
      );
      const customChanged = Object.keys({ ...current.customFields, ...next.customFields }).filter(
        (k) => next.customFields[k] !== current.customFields[k],
      );
      if (changed.length === 0) return this.load(tx, customerId);
      await tx
        .update(customers)
        .set({
          ...next,
          ...(next.serviceEmails !== current.serviceEmails
            ? {
                serviceEmailsSource: 'staff' as const,
                serviceEmailsChangedAt: new Date(),
                serviceEmailsChangedByUserId: tenant.userId,
              }
            : {}),
          version: sql`${customers.version} + 1`,
        })
        .where(eq(customers.id, customerId));
      await this.audit(
        tx,
        tenant,
        'customer.updated',
        { type: 'customer', id: customerId },
        {
          changed,
          ...(customChanged.length > 0
            ? {
                customFields: Object.fromEntries(
                  customChanged.map((k) => [
                    k,
                    { from: current.customFields[k] ?? null, to: next.customFields[k] ?? null },
                  ]),
                ),
              }
            : {}),
          ...(override ? { duplicateOverride: override } : {}),
        },
      );
      return this.load(tx, customerId);
    });
  }

  setArchived(tenant: TenantContext, customerId: string, archived: boolean): Promise<Customer> {
    return this.tx(tenant, async (tx) => {
      const current = await this.lockCustomer(tx, customerId);
      const status = archived ? 'archived' : 'active';
      if (current.status !== status) {
        await tx
          .update(customers)
          .set({
            status,
            archivedAt: archived ? new Date() : null,
            version: sql`${customers.version} + 1`,
          })
          .where(eq(customers.id, customerId));
        await this.audit(tx, tenant, archived ? 'customer.archived' : 'customer.restored', {
          type: 'customer',
          id: customerId,
        });
      }
      return this.load(tx, customerId);
    });
  }

  // ---- Timeline and notes --------------------------------------------------------------------

  /**
   * CRM-003: notes, everything recorded about the customer's requests, quotes, jobs, visits,
   * projects, invoices and payments, and the emails sent to them. Each entry shows only to members
   * who may read the record it is about.
   */
  timeline(tenant: TenantContext, customerId: string): Promise<{ data: TimelineEntry[] }> {
    return this.tx(tenant, async (tx) => {
      await this.requireCustomer(tx, customerId);
      const org = tenant.organizationId;
      const notes = await tx
        .select({
          id: customerNotes.id,
          occurredAt: customerNotes.createdAt,
          userId: customerNotes.authorUserId,
          name: users.name,
          body: customerNotes.body,
        })
        .from(customerNotes)
        .innerJoin(users, eq(users.id, customerNotes.authorUserId))
        .where(eq(customerNotes.customerId, customerId))
        .orderBy(desc(customerNotes.createdAt))
        .limit(100);
      const events = await tx
        .select(timelineEventColumns)
        .from(auditEvents)
        .leftJoin(users, eq(users.id, auditEvents.actorUserId))
        .where(
          and(
            eq(auditEvents.organizationId, org),
            inArray(auditEvents.entityType, readable(EVENT_ACCESS, tenant)),
            // Payments are recorded against invoices but shown only with payment.read (FIN-005).
            tenant.permissions.has('payment.read')
              ? undefined
              : sql`${auditEvents.action} not like 'payment.%'`,
            or(
              and(eq(auditEvents.entityType, 'customer'), eq(auditEvents.entityId, customerId)),
              sql`${auditEvents.metadata}->>'customerId' = ${customerId}`,
            ),
          ),
        )
        .orderBy(desc(auditEvents.id))
        .limit(100);
      const templates = readable(MESSAGE_ACCESS, tenant) as NotificationTemplate[];
      const messages =
        templates.length === 0
          ? []
          : await tx
              .select({
                id: notificationMessages.id,
                occurredAt: notificationMessages.createdAt,
                template: notificationMessages.template,
                status: notificationMessages.status,
                suppressReason: notificationMessages.suppressReason,
                recipientEmail: notificationMessages.recipientEmail,
                sentAt: notificationMessages.sentAt,
                entityType: notificationMessages.entityType,
                entityId: notificationMessages.entityId,
              })
              .from(notificationMessages)
              .where(
                and(
                  eq(notificationMessages.organizationId, org),
                  eq(notificationMessages.recipientCustomerId, customerId),
                  inArray(notificationMessages.template, templates),
                ),
              )
              .orderBy(desc(notificationMessages.createdAt))
              .limit(100);
      const entries: TimelineEntry[] = [
        ...notes.map((n) => ({
          id: n.id,
          kind: 'note' as const,
          occurredAt: n.occurredAt.toISOString(),
          actor: { userId: n.userId, name: n.name },
          body: n.body,
          entity: null,
          metadata: {},
        })),
        ...events.map(eventEntry),
        ...messages.map((m) => ({
          id: m.id,
          kind: 'message' as const,
          occurredAt: m.occurredAt.toISOString(),
          actor: { userId: null, name: null },
          body: m.template,
          entity: m.entityType && m.entityId ? { type: m.entityType, id: m.entityId } : null,
          metadata: {
            status: m.status,
            recipientEmail: m.recipientEmail,
            suppressReason: m.suppressReason,
            sentAt: m.sentAt?.toISOString() ?? null,
          },
        })),
      ];
      entries.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.id.localeCompare(a.id));
      return { data: entries.slice(0, 100) };
    });
  }

  addNote(tenant: TenantContext, customerId: string, body: string): Promise<TimelineEntry> {
    return this.tx(tenant, async (tx) => {
      await this.requireCustomer(tx, customerId);
      await assertCustomerVisible(tx, tenant, customerId);
      const [note] = await tx
        .insert(customerNotes)
        .values({
          organizationId: tenant.organizationId,
          customerId,
          authorUserId: tenant.userId,
          body,
        })
        .returning();
      const [author] = await tx
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, tenant.userId));
      return {
        id: note!.id,
        kind: 'note',
        occurredAt: note!.createdAt.toISOString(),
        actor: { userId: tenant.userId, name: author?.name ?? null },
        body: note!.body,
        entity: null,
        metadata: {},
      };
    });
  }

  // ---- Contacts ------------------------------------------------------------------------------

  addContact(tenant: TenantContext, customerId: string, input: CreateContactInput) {
    return this.tx(tenant, async (tx) => {
      await this.requireCustomer(tx, customerId);
      if (input.isPrimary) await this.clearPrimary(tx, customerId);
      const [contact] = await tx
        .insert(customerContacts)
        .values({ organizationId: tenant.organizationId, customerId, ...input })
        .returning();
      await this.audit(
        tx,
        tenant,
        'customer.contact_added',
        { type: 'customer_contact', id: contact!.id },
        {
          customerId,
        },
      );
      return toContact(contact!);
    });
  }

  updateContact(
    tenant: TenantContext,
    customerId: string,
    contactId: string,
    input: UpdateContactInput,
  ): Promise<CustomerContact> {
    return this.tx(tenant, async (tx) => {
      const contact = await this.requireContact(tx, customerId, contactId);
      if (input.isPrimary && !contact.isPrimary) await this.clearPrimary(tx, customerId);
      const [updated] = await tx
        .update(customerContacts)
        .set(input)
        .where(eq(customerContacts.id, contactId))
        .returning();
      await this.audit(
        tx,
        tenant,
        'customer.contact_updated',
        { type: 'customer_contact', id: contactId },
        {
          customerId,
          changed: Object.keys(input),
        },
      );
      return toContact(updated!);
    });
  }

  removeContact(tenant: TenantContext, customerId: string, contactId: string): Promise<void> {
    return this.tx(tenant, async (tx) => {
      await this.requireContact(tx, customerId, contactId);
      await tx.delete(customerContacts).where(eq(customerContacts.id, contactId));
      await this.audit(
        tx,
        tenant,
        'customer.contact_removed',
        { type: 'customer_contact', id: contactId },
        {
          customerId,
        },
      );
    });
  }

  private clearPrimary(tx: Transaction, customerId: string) {
    return tx
      .update(customerContacts)
      .set({ isPrimary: false })
      .where(
        and(eq(customerContacts.customerId, customerId), eq(customerContacts.isPrimary, true)),
      );
  }

  private async requireContact(tx: Transaction, customerId: string, contactId: string) {
    const [contact] = await tx
      .select()
      .from(customerContacts)
      .where(and(eq(customerContacts.id, contactId), eq(customerContacts.customerId, customerId)))
      .for('update');
    if (!contact) throw new ApiError(404, 'contact_not_found', 'Contact not found.');
    return contact;
  }

  // ---- Locations -----------------------------------------------------------------------------

  addLocation(tenant: TenantContext, customerId: string, input: CreateLocationInput) {
    return this.tx(tenant, async (tx) => {
      await this.requireCustomer(tx, customerId);
      const location = await this.insertLocation(tx, tenant, customerId, input);
      return toLocation(location);
    });
  }

  getLocation(tenant: TenantContext, locationId: string): Promise<ServiceLocation> {
    return this.tx(tenant, async (tx) => {
      const location = await this.requireLocation(tx, locationId);
      try {
        await assertCustomerVisible(tx, tenant, location.customerId);
      } catch {
        throw new ApiError(404, 'location_not_found', 'Service location not found.');
      }
      return toLocation(location);
    });
  }

  updateLocation(
    tenant: TenantContext,
    locationId: string,
    input: UpdateLocationInput,
  ): Promise<ServiceLocation> {
    return this.tx(tenant, async (tx) => {
      const current = await this.requireLocation(tx, locationId, true);
      if (current.version !== input.version) throw staleVersion();
      const { version: _v, latitude, longitude, ...patch } = input;
      const coordinates =
        latitude !== undefined || longitude !== undefined
          ? {
              latitude: latitude == null ? null : String(latitude),
              longitude: longitude == null ? null : String(longitude),
            }
          : {};
      const [updated] = await tx
        .update(serviceLocations)
        .set({ ...patch, ...coordinates, version: sql`${serviceLocations.version} + 1` })
        .where(eq(serviceLocations.id, locationId))
        .returning();
      const action =
        patch.status && patch.status !== current.status
          ? patch.status === 'inactive'
            ? 'location.deactivated'
            : 'location.reactivated'
          : 'location.updated';
      await this.audit(
        tx,
        tenant,
        action,
        { type: 'service_location', id: locationId },
        {
          customerId: current.customerId,
          changed: Object.keys(input).filter((k) => k !== 'version'),
        },
      );
      return toLocation(updated!);
    });
  }

  private async insertLocation(
    tx: Transaction,
    tenant: TenantContext,
    customerId: string,
    input: CreateLocationInput,
  ) {
    let timezone = input.timezone;
    if (!timezone) {
      const [org] = await tx
        .select({ timezone: organizations.timezone })
        .from(organizations)
        .where(eq(organizations.id, tenant.organizationId));
      timezone = org!.timezone;
    }
    const { latitude, longitude, ...fields } = input;
    const [location] = await tx
      .insert(serviceLocations)
      .values({
        organizationId: tenant.organizationId,
        customerId,
        ...fields,
        timezone,
        latitude: latitude == null ? null : String(latitude),
        longitude: longitude == null ? null : String(longitude),
      })
      .returning();
    await this.audit(
      tx,
      tenant,
      'location.created',
      { type: 'service_location', id: location!.id },
      {
        customerId,
      },
    );
    return location!;
  }

  private async requireLocation(tx: Transaction, locationId: string, forUpdate = false) {
    const query = tx.select().from(serviceLocations).where(eq(serviceLocations.id, locationId));
    const [location] = await (forUpdate ? query.for('update') : query);
    if (!location) throw new ApiError(404, 'location_not_found', 'Service location not found.');
    return location;
  }

  // ---- Loading -------------------------------------------------------------------------------

  private async requireCustomer(tx: Transaction, customerId: string) {
    const [row] = await tx
      .select({ id: customers.id })
      .from(customers)
      .where(eq(customers.id, customerId));
    if (!row) throw notFound();
  }

  private async lockCustomer(tx: Transaction, customerId: string): Promise<CustomerRow> {
    const [row] = await tx
      .select()
      .from(customers)
      .where(eq(customers.id, customerId))
      .for('update');
    if (!row) throw notFound();
    return row;
  }

  private async load(tx: Transaction, customerId: string): Promise<Customer> {
    const [row] = await tx.select().from(customers).where(eq(customers.id, customerId));
    if (!row) throw notFound();
    const [branch] = await tx
      .select({ id: branches.id, name: branches.name })
      .from(branches)
      .where(eq(branches.id, row.branchId));
    const [changedBy] = row.serviceEmailsChangedByUserId
      ? await tx
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(eq(users.id, row.serviceEmailsChangedByUserId))
      : [];
    const contacts = await tx
      .select()
      .from(customerContacts)
      .where(eq(customerContacts.customerId, customerId))
      .orderBy(desc(customerContacts.isPrimary), asc(customerContacts.name));
    const locations = await tx
      .select()
      .from(serviceLocations)
      .where(eq(serviceLocations.customerId, customerId))
      .orderBy(asc(serviceLocations.createdAt), asc(serviceLocations.id));
    return {
      id: row.id,
      customerType: row.customerType,
      displayName: row.displayName,
      branch: branch!,
      firstName: row.firstName,
      lastName: row.lastName,
      companyName: row.companyName,
      email: row.email,
      phone: row.phone,
      tags: row.tags,
      internalNotes: row.internalNotes,
      serviceEmails: row.serviceEmails,
      customFields: row.customFields,
      serviceEmailsChange:
        row.serviceEmailsSource && row.serviceEmailsChangedAt
          ? {
              source: row.serviceEmailsSource,
              at: row.serviceEmailsChangedAt.toISOString(),
              by: changedBy ?? null,
            }
          : null,
      status: row.status,
      archivedAt: row.archivedAt?.toISOString() ?? null,
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      contacts: contacts.map(toContact),
      locations: locations.map(toLocation),
    };
  }
}

/** Name columns with explicit nulls (an individual may also have a company, e.g. an employer). */
function namesFor(v: {
  customerType: 'individual' | 'business';
  firstName?: string | null;
  lastName?: string | null;
  companyName?: string | null;
}) {
  return {
    firstName: v.firstName ?? null,
    lastName: v.lastName ?? null,
    companyName: v.companyName ?? null,
  };
}

function staleVersion() {
  return new ApiError(
    409,
    'edit_conflict',
    'Someone else changed this record while you were editing. Reload to see their changes.',
  );
}

function toSummary(r: {
  id: string;
  customerType: 'individual' | 'business';
  displayName: string;
  email: string | null;
  phone: string | null;
  tags: string[];
  status: 'active' | 'archived';
  createdAt: Date;
  primaryCity: string | null;
}): CustomerSummary {
  return { ...r, createdAt: r.createdAt.toISOString() };
}

function toContact(c: ContactRow): CustomerContact {
  return {
    id: c.id,
    name: c.name,
    jobTitle: c.jobTitle,
    email: c.email,
    phone: c.phone,
    isPrimary: c.isPrimary,
  };
}

function toLocation(l: LocationRow): ServiceLocation {
  return {
    id: l.id,
    customerId: l.customerId,
    name: l.name,
    line1: l.line1,
    line2: l.line2,
    city: l.city,
    region: l.region,
    postalCode: l.postalCode,
    countryCode: l.countryCode,
    timezone: l.timezone,
    latitude: l.latitude === null ? null : Number(l.latitude),
    longitude: l.longitude === null ? null : Number(l.longitude),
    accessInstructions: l.accessInstructions,
    status: l.status,
    version: l.version,
  };
}
