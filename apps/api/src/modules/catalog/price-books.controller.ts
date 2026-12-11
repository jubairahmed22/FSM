import { Controller, Inject } from '@nestjs/common';
import {
  priceBookRoutes,
  type CreatePriceBookInput,
  type PriceQuery,
  type UpdatePriceBookInput,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { PriceBooksService } from './price-books.service.js';

@Controller()
export class PriceBooksController {
  constructor(@Inject(PriceBooksService) private readonly books: PriceBooksService) {}

  @Contract(priceBookRoutes.list)
  list(@Tenant() t: TenantContext, @Input('query') q: { status: 'active' | 'archived' | 'all' }) {
    return this.books.list(t, q.status);
  }

  @Contract(priceBookRoutes.create)
  create(@Tenant() t: TenantContext, @Input('body') body: CreatePriceBookInput) {
    return this.books.create(t, body);
  }

  @Contract(priceBookRoutes.update)
  update(
    @Tenant() t: TenantContext,
    @Input('params') p: { priceBookId: string },
    @Input('body') body: UpdatePriceBookInput,
  ) {
    return this.books.update(t, p.priceBookId, body);
  }

  @Contract(priceBookRoutes.resolve)
  resolve(@Tenant() t: TenantContext, @Input('query') q: PriceQuery) {
    return this.books.resolve(t, q);
  }
}
