import { Inject, Injectable } from '@nestjs/common';
import type {
  CatalogItem,
  CatalogItemQuery,
  CreateCatalogItemInput,
  CreateCategoryInput,
  ServiceCategory,
  UpdateCatalogItemInput,
  UpdateCategoryInput,
} from '@fsm/contracts';
import {
  and,
  asc,
  catalogItems,
  eq,
  or,
  recordAuditEvent,
  serviceCategories,
  sql,
  withTenant,
  type DatabaseHandle,
  type SQL,
  type Transaction,
} from '@fsm/database';
import { ApiError, pgErrorOf, RequestValidationError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { DATABASE } from '../../database/database.module.js';
import { likeEscape } from '../customers/customer-rules.js';

type CategoryRow = typeof serviceCategories.$inferSelect;
type ItemRow = typeof catalogItems.$inferSelect;

const categoryNotFound = () =>
  new ApiError(404, 'category_not_found', 'Service category not found.');
const itemNotFound = () => new ApiError(404, 'catalog_item_not_found', 'Catalog item not found.');
const conflict = () =>
  new ApiError(
    409,
    'edit_conflict',
    'Someone else changed this while you were editing. Reload to see their changes.',
  );
const nameTaken = () =>
  new ApiError(409, 'category_name_taken', 'A category with this name already exists.');

/** Service catalog (CAT-001..003). Items are archived, never deleted, so documents keep them. */
@Injectable()
export class CatalogService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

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

  // ---- Categories ----------------------------------------------------------------------------

  private categorySelect(tx: Transaction) {
    return tx
      .select({
        category: serviceCategories,
        itemCount: sql<number>`(
          select count(*)::int from ${catalogItems} i
          where i.category_id = "service_categories"."id" and i.status = 'active')`,
      })
      .from(serviceCategories)
      .$dynamic();
  }

  listCategories(tenant: TenantContext, status: 'active' | 'archived' | 'all') {
    return this.tx(tenant, async (tx) => {
      const rows = await this.categorySelect(tx)
        .where(
          and(
            eq(serviceCategories.organizationId, tenant.organizationId),
            status === 'all' ? undefined : eq(serviceCategories.status, status),
          ),
        )
        .orderBy(asc(serviceCategories.name));
      return { data: rows.map((r) => presentCategory(r.category, r.itemCount)) };
    });
  }

  private async loadCategory(tx: Transaction, tenant: TenantContext, id: string) {
    const [row] = await this.categorySelect(tx).where(
      and(
        eq(serviceCategories.organizationId, tenant.organizationId),
        eq(serviceCategories.id, id),
      ),
    );
    if (!row) throw categoryNotFound();
    return presentCategory(row.category, row.itemCount);
  }

  async createCategory(tenant: TenantContext, input: CreateCategoryInput) {
    try {
      return await this.tx(tenant, async (tx) => {
        const [row] = await tx
          .insert(serviceCategories)
          .values({ organizationId: tenant.organizationId, ...input })
          .returning();
        await this.audit(tx, tenant, 'catalog.category_created', {
          type: 'service_category',
          id: row!.id,
        });
        return presentCategory(row!, 0);
      });
    } catch (error) {
      if (pgErrorOf(error)?.code === '23505') throw nameTaken();
      throw error;
    }
  }

  async updateCategory(tenant: TenantContext, id: string, input: UpdateCategoryInput) {
    try {
      return await this.tx(tenant, async (tx) => {
        const { version, ...changes } = input;
        const [row] = await tx
          .update(serviceCategories)
          .set({
            ...changes,
            ...(changes.status
              ? {
                  archivedAt:
                    changes.status === 'archived' ? sql`coalesce(archived_at, now())` : null,
                }
              : {}),
            version: sql`${serviceCategories.version} + 1`,
          })
          .where(
            and(
              eq(serviceCategories.organizationId, tenant.organizationId),
              eq(serviceCategories.id, id),
              eq(serviceCategories.version, version),
            ),
          )
          .returning({ id: serviceCategories.id });
        if (!row) {
          await this.loadCategory(tx, tenant, id); // 404 if missing
          throw conflict();
        }
        await this.audit(
          tx,
          tenant,
          'catalog.category_updated',
          { type: 'service_category', id },
          { changed: Object.keys(changes) },
        );
        return this.loadCategory(tx, tenant, id);
      });
    } catch (error) {
      if (pgErrorOf(error)?.code === '23505') throw nameTaken();
      throw error;
    }
  }

  // ---- Items ---------------------------------------------------------------------------------

  private itemSelect(tx: Transaction) {
    return tx
      .select({ item: catalogItems, categoryName: serviceCategories.name })
      .from(catalogItems)
      .leftJoin(serviceCategories, eq(serviceCategories.id, catalogItems.categoryId))
      .$dynamic();
  }

  listItems(tenant: TenantContext, query: CatalogItemQuery) {
    return this.tx(tenant, async (tx) => {
      const conditions: (SQL | undefined)[] = [
        eq(catalogItems.organizationId, tenant.organizationId),
      ];
      if (query.status !== 'all') conditions.push(eq(catalogItems.status, query.status));
      if (query.type) conditions.push(eq(catalogItems.itemType, query.type));
      if (query.categoryId) conditions.push(eq(catalogItems.categoryId, query.categoryId));
      if (query.q) {
        const pattern = `%${likeEscape(query.q)}%`;
        conditions.push(
          or(
            sql`${catalogItems.name} ilike ${pattern}`,
            sql`${catalogItems.description} ilike ${pattern}`,
          ),
        );
      }
      const rows = await this.itemSelect(tx)
        .where(and(...conditions))
        .orderBy(asc(catalogItems.name), asc(catalogItems.id))
        .limit(1000);
      return { data: rows.map((r) => presentItem(r.item, r.categoryName, tenant)) };
    });
  }

  private async loadItem(tx: Transaction, tenant: TenantContext, id: string) {
    const [row] = await this.itemSelect(tx).where(
      and(eq(catalogItems.organizationId, tenant.organizationId), eq(catalogItems.id, id)),
    );
    if (!row) throw itemNotFound();
    return presentItem(row.item, row.categoryName, tenant);
  }

  getItem(tenant: TenantContext, id: string) {
    return this.tx(tenant, (tx) => this.loadItem(tx, tenant, id));
  }

  /** New and re-categorised items need an active category of this organization. */
  private async requireActiveCategory(tx: Transaction, tenant: TenantContext, id: string) {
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
          path: 'body.categoryId',
          code: 'invalid_category',
          message: 'Choose an active category',
        },
      ]);
    }
  }

  createItem(tenant: TenantContext, input: CreateCatalogItemInput): Promise<CatalogItem> {
    return this.tx(tenant, async (tx) => {
      if (input.categoryId) await this.requireActiveCategory(tx, tenant, input.categoryId);
      const [row] = await tx
        .insert(catalogItems)
        .values({ organizationId: tenant.organizationId, ...input })
        .returning({ id: catalogItems.id });
      await this.audit(
        tx,
        tenant,
        'catalog.item_created',
        { type: 'catalog_item', id: row!.id },
        { itemType: input.itemType },
      );
      return this.loadItem(tx, tenant, row!.id);
    });
  }

  updateItem(tenant: TenantContext, id: string, input: UpdateCatalogItemInput) {
    return this.tx(tenant, async (tx) => {
      const { version, ...changes } = input;
      if (changes.categoryId) await this.requireActiveCategory(tx, tenant, changes.categoryId);
      const [row] = await tx
        .update(catalogItems)
        .set({
          ...changes,
          ...(changes.status
            ? {
                archivedAt:
                  changes.status === 'archived' ? sql`coalesce(archived_at, now())` : null,
              }
            : {}),
          version: sql`${catalogItems.version} + 1`,
        })
        .where(
          and(
            eq(catalogItems.organizationId, tenant.organizationId),
            eq(catalogItems.id, id),
            eq(catalogItems.version, version),
          ),
        )
        .returning({ id: catalogItems.id });
      if (!row) {
        await this.loadItem(tx, tenant, id);
        throw conflict();
      }
      await this.audit(
        tx,
        tenant,
        'catalog.item_updated',
        { type: 'catalog_item', id },
        { changed: Object.keys(changes) },
      );
      return this.loadItem(tx, tenant, id);
    });
  }
}

function presentCategory(row: CategoryRow, itemCount: number): ServiceCategory {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    status: row.status,
    itemCount,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Postgres returns numeric(18,6) as "12.500000"; trim trailing zeros for display and APIs. */
const trimDecimal = (v: string) => (v.includes('.') ? v.replace(/\.?0+$/, '') : v);

function presentItem(
  row: ItemRow,
  categoryName: string | null,
  tenant: TenantContext,
): CatalogItem {
  return {
    id: row.id,
    categoryId: row.categoryId,
    categoryName,
    itemType: row.itemType,
    name: row.name,
    description: row.description,
    unit: row.unit,
    unitPrice: trimDecimal(row.unitPrice),
    // CAT-003: cost and margin are visible only to people who manage pricing.
    ...(tenant.permissions.has('service.manage')
      ? { internalCost: row.internalCost === null ? null : trimDecimal(row.internalCost) }
      : {}),
    taxTreatment: row.taxTreatment,
    defaultDurationMinutes: row.defaultDurationMinutes,
    status: row.status,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
