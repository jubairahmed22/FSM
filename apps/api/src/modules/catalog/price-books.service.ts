import { Inject, Injectable } from '@nestjs/common';
import type {
  CreatePriceBookInput,
  PriceBook,
  PriceQuery,
  ResolvedPrices,
  UpdatePriceBookInput,
} from '@fsm/contracts';
import {
  and,
  asc,
  branches,
  catalogItems,
  customers,
  eq,
  inArray,
  organizations,
  priceBookEntries,
  priceBooks,
  recordAuditEvent,
  sql,
  withTenant,
  type DatabaseHandle,
  type Transaction,
} from '@fsm/database';
import { instantToWallTime, normalizeDecimal, resolvePrices } from '@fsm/domain';
import { ApiError, pgErrorOf, RequestValidationError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { DATABASE } from '../../database/database.module.js';

type BookRow = typeof priceBooks.$inferSelect;

const notFound = () => new ApiError(404, 'price_book_not_found', 'Price book not found.');
const nameTaken = () =>
  new ApiError(409, 'price_book_name_taken', 'A price book with this name already exists.');
const invalid = (path: string, code: string, message: string) =>
  new RequestValidationError([{ path, code, message }]);

/**
 * CAT-005: the price of each active catalog item (or just `itemIds`) for a customer on a local
 * date, from the applicable price books ranked by @fsm/domain. Shared with quotes, which record
 * the book a line's price came from.
 */
export async function resolveCustomerPrices(
  tx: Transaction,
  organizationId: string,
  customerId: string,
  options: { date?: string; itemIds?: readonly string[] } = {},
) {
  const [customer] = await tx
    .select({ branchId: customers.branchId, tags: customers.tags })
    .from(customers)
    .where(and(eq(customers.organizationId, organizationId), eq(customers.id, customerId)));
  if (!customer) return null;
  let date = options.date;
  if (!date) {
    const [org] = await tx
      .select({ timezone: organizations.timezone })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    date = instantToWallTime(Date.now(), org!.timezone).date;
  }
  const items = await tx
    .select({ id: catalogItems.id, unitPrice: catalogItems.unitPrice })
    .from(catalogItems)
    .where(
      and(
        eq(catalogItems.organizationId, organizationId),
        options.itemIds
          ? inArray(catalogItems.id, [...options.itemIds])
          : eq(catalogItems.status, 'active'),
      ),
    )
    .orderBy(asc(catalogItems.name), asc(catalogItems.id));
  const books = await tx
    .select()
    .from(priceBooks)
    .where(and(eq(priceBooks.organizationId, organizationId), eq(priceBooks.status, 'active')));
  const entryRows =
    books.length === 0 || items.length === 0
      ? []
      : await tx
          .select({
            priceBookId: priceBookEntries.priceBookId,
            catalogItemId: priceBookEntries.catalogItemId,
            unitPrice: priceBookEntries.unitPrice,
          })
          .from(priceBookEntries)
          .where(
            and(
              eq(priceBookEntries.organizationId, organizationId),
              inArray(
                priceBookEntries.priceBookId,
                books.map((b) => b.id),
              ),
            ),
          );
  const entries = new Map<string, Map<string, string>>();
  for (const e of entryRows) {
    if (!entries.has(e.priceBookId)) entries.set(e.priceBookId, new Map());
    entries.get(e.priceBookId)!.set(e.catalogItemId, normalizeDecimal(e.unitPrice));
  }
  const prices = resolvePrices(
    items.map((i) => ({ id: i.id, unitPrice: normalizeDecimal(i.unitPrice) })),
    books,
    entries,
    { branchId: customer.branchId, customerTags: customer.tags, date },
  );
  return { date, prices };
}

@Injectable()
export class PriceBooksService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  private tx<T>(tenant: TenantContext, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(this.database.db, tenant, fn);
  }

  private audit(
    tx: Transaction,
    tenant: TenantContext,
    action: string,
    id: string,
    metadata: Record<string, unknown>,
  ) {
    return recordAuditEvent(tx, {
      organizationId: tenant.organizationId,
      actor: { type: 'user', userId: tenant.userId },
      action,
      entityType: 'price_book',
      entityId: id,
      request: currentRequestContext(),
      metadata,
    });
  }

  private async present(tx: Transaction, rows: BookRow[]): Promise<PriceBook[]> {
    if (rows.length === 0) return [];
    const org = rows[0]!.organizationId;
    const entryRows = await tx
      .select({
        priceBookId: priceBookEntries.priceBookId,
        catalogItemId: priceBookEntries.catalogItemId,
        unitPrice: priceBookEntries.unitPrice,
        itemName: catalogItems.name,
      })
      .from(priceBookEntries)
      .innerJoin(
        catalogItems,
        and(
          eq(catalogItems.organizationId, priceBookEntries.organizationId),
          eq(catalogItems.id, priceBookEntries.catalogItemId),
        ),
      )
      .where(
        and(
          eq(priceBookEntries.organizationId, org),
          inArray(
            priceBookEntries.priceBookId,
            rows.map((r) => r.id),
          ),
        ),
      )
      .orderBy(asc(catalogItems.name));
    const branchIds = [...new Set(rows.map((r) => r.branchId).filter((b) => b !== null))];
    const branchRows =
      branchIds.length === 0
        ? []
        : await tx
            .select({ id: branches.id, name: branches.name })
            .from(branches)
            .where(and(eq(branches.organizationId, org), inArray(branches.id, branchIds)));
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      branch: branchRows.find((b) => b.id === r.branchId) ?? null,
      customerTag: r.customerTag,
      effectiveFrom: r.effectiveFrom,
      effectiveTo: r.effectiveTo,
      status: r.status,
      entries: entryRows
        .filter((e) => e.priceBookId === r.id)
        .map((e) => ({
          catalogItemId: e.catalogItemId,
          itemName: e.itemName,
          unitPrice: normalizeDecimal(e.unitPrice),
        })),
      version: r.version,
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  private async load(tx: Transaction, tenant: TenantContext, id: string) {
    const [row] = await tx
      .select()
      .from(priceBooks)
      .where(and(eq(priceBooks.organizationId, tenant.organizationId), eq(priceBooks.id, id)));
    if (!row) throw notFound();
    return (await this.present(tx, [row]))[0]!;
  }

  list(tenant: TenantContext, status: 'active' | 'archived' | 'all') {
    return this.tx(tenant, async (tx) => {
      const rows = await tx
        .select()
        .from(priceBooks)
        .where(
          and(
            eq(priceBooks.organizationId, tenant.organizationId),
            status === 'all' ? undefined : eq(priceBooks.status, status),
          ),
        )
        .orderBy(asc(priceBooks.name));
      return { data: await this.present(tx, rows) };
    });
  }

  private async validate(
    tx: Transaction,
    tenant: TenantContext,
    input: { branchId?: string | null; entries?: { catalogItemId: string }[] },
  ) {
    if (input.branchId) {
      const [branch] = await tx
        .select({ id: branches.id })
        .from(branches)
        .where(
          and(eq(branches.organizationId, tenant.organizationId), eq(branches.id, input.branchId)),
        );
      if (!branch) throw invalid('body.branchId', 'invalid_branch', 'Choose one of your branches');
    }
    const ids = [...new Set((input.entries ?? []).map((e) => e.catalogItemId))];
    if (ids.length === 0) return;
    const known = new Set(
      (
        await tx
          .select({ id: catalogItems.id })
          .from(catalogItems)
          .where(
            and(
              eq(catalogItems.organizationId, tenant.organizationId),
              inArray(catalogItems.id, ids),
            ),
          )
      ).map((r) => r.id),
    );
    input.entries!.forEach((e, i) => {
      if (!known.has(e.catalogItemId)) {
        throw invalid(`body.entries.${i}.catalogItemId`, 'invalid_item', 'Unknown catalog item');
      }
    });
  }

  private async replaceEntries(
    tx: Transaction,
    tenant: TenantContext,
    priceBookId: string,
    entries: { catalogItemId: string; unitPrice: string }[],
  ) {
    await tx
      .delete(priceBookEntries)
      .where(
        and(
          eq(priceBookEntries.organizationId, tenant.organizationId),
          eq(priceBookEntries.priceBookId, priceBookId),
        ),
      );
    if (entries.length === 0) return;
    await tx.insert(priceBookEntries).values(
      entries.map((e) => ({
        organizationId: tenant.organizationId,
        priceBookId,
        catalogItemId: e.catalogItemId,
        unitPrice: e.unitPrice,
      })),
    );
  }

  async create(tenant: TenantContext, input: CreatePriceBookInput): Promise<PriceBook> {
    try {
      return await this.tx(tenant, async (tx) => {
        await this.validate(tx, tenant, input);
        const { entries, ...book } = input;
        const [row] = await tx
          .insert(priceBooks)
          .values({ ...book, organizationId: tenant.organizationId })
          .returning({ id: priceBooks.id });
        await this.replaceEntries(tx, tenant, row!.id, entries);
        await this.audit(tx, tenant, 'price_book.created', row!.id, {
          name: book.name,
          branchId: book.branchId,
          customerTag: book.customerTag,
          effectiveFrom: book.effectiveFrom,
          effectiveTo: book.effectiveTo,
          entries: entries.length,
        });
        return this.load(tx, tenant, row!.id);
      });
    } catch (error) {
      if (pgErrorOf(error)?.constraint === 'price_books_org_name_unique') throw nameTaken();
      throw error;
    }
  }

  async update(tenant: TenantContext, id: string, input: UpdatePriceBookInput): Promise<PriceBook> {
    try {
      return await this.tx(tenant, async (tx) => {
        const [before] = await tx
          .select()
          .from(priceBooks)
          .where(and(eq(priceBooks.organizationId, tenant.organizationId), eq(priceBooks.id, id)))
          .for('update');
        if (!before) throw notFound();
        if (before.version !== input.version) {
          throw new ApiError(
            409,
            'edit_conflict',
            'Someone else changed this price book. Reload to see their changes.',
          );
        }
        await this.validate(tx, tenant, input);
        const { version: _version, entries, ...changes } = input;
        const from =
          changes.effectiveFrom !== undefined ? changes.effectiveFrom : before.effectiveFrom;
        const to = changes.effectiveTo !== undefined ? changes.effectiveTo : before.effectiveTo;
        if (from && to && from > to) {
          throw invalid('body.effectiveTo', 'dates_out_of_order', 'End on or after the start date');
        }
        await tx
          .update(priceBooks)
          .set({
            ...changes,
            ...(changes.status && changes.status !== before.status
              ? { archivedAt: changes.status === 'archived' ? new Date() : null }
              : {}),
            version: sql`${priceBooks.version} + 1`,
          })
          .where(and(eq(priceBooks.organizationId, tenant.organizationId), eq(priceBooks.id, id)));
        if (entries) await this.replaceEntries(tx, tenant, id, entries);
        await this.audit(tx, tenant, 'price_book.updated', id, {
          name: changes.name ?? before.name,
          changed: [...Object.keys(changes), ...(entries ? ['entries'] : [])],
          ...(entries ? { entries: entries.length } : {}),
        });
        return this.load(tx, tenant, id);
      });
    } catch (error) {
      if (pgErrorOf(error)?.constraint === 'price_books_org_name_unique') throw nameTaken();
      throw error;
    }
  }

  resolve(tenant: TenantContext, query: PriceQuery): Promise<ResolvedPrices> {
    return this.tx(tenant, async (tx) => {
      const resolved = await resolveCustomerPrices(tx, tenant.organizationId, query.customerId, {
        date: query.date,
      });
      if (!resolved) throw new ApiError(404, 'customer_not_found', 'Customer not found.');
      return { customerId: query.customerId, ...resolved };
    });
  }
}
