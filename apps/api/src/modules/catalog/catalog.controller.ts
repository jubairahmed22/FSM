import { Controller, Inject } from '@nestjs/common';
import {
  catalogRoutes,
  type CatalogItemQuery,
  type CreateCatalogItemInput,
  type CreateCategoryInput,
  type UpdateCatalogItemInput,
  type UpdateCategoryInput,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { CatalogService } from './catalog.service.js';

@Controller()
export class CatalogController {
  constructor(@Inject(CatalogService) private readonly catalog: CatalogService) {}

  @Contract(catalogRoutes.listCategories)
  listCategories(
    @Tenant() t: TenantContext,
    @Input('query') q: { status: 'active' | 'archived' | 'all' },
  ) {
    return this.catalog.listCategories(t, q.status);
  }

  @Contract(catalogRoutes.createCategory)
  createCategory(@Tenant() t: TenantContext, @Input('body') body: CreateCategoryInput) {
    return this.catalog.createCategory(t, body);
  }

  @Contract(catalogRoutes.updateCategory)
  updateCategory(
    @Tenant() t: TenantContext,
    @Input('params') p: { categoryId: string },
    @Input('body') body: UpdateCategoryInput,
  ) {
    return this.catalog.updateCategory(t, p.categoryId, body);
  }

  @Contract(catalogRoutes.listItems)
  listItems(@Tenant() t: TenantContext, @Input('query') q: CatalogItemQuery) {
    return this.catalog.listItems(t, q);
  }

  @Contract(catalogRoutes.createItem)
  createItem(@Tenant() t: TenantContext, @Input('body') body: CreateCatalogItemInput) {
    return this.catalog.createItem(t, body);
  }

  @Contract(catalogRoutes.getItem)
  getItem(@Tenant() t: TenantContext, @Input('params') p: { itemId: string }) {
    return this.catalog.getItem(t, p.itemId);
  }

  @Contract(catalogRoutes.updateItem)
  updateItem(
    @Tenant() t: TenantContext,
    @Input('params') p: { itemId: string },
    @Input('body') body: UpdateCatalogItemInput,
  ) {
    return this.catalog.updateItem(t, p.itemId, body);
  }
}
