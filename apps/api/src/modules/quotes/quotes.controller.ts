import { Controller, Inject } from '@nestjs/common';
import {
  quoteRoutes,
  type CreateQuoteInput,
  type QuoteListQuery,
  type UpdateQuoteInput,
  type VoidQuoteInput,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { QuotesService } from './quotes.service.js';

type Params = { quoteId: string };

@Controller()
export class QuotesController {
  constructor(@Inject(QuotesService) private readonly quotes: QuotesService) {}

  @Contract(quoteRoutes.list)
  list(@Tenant() t: TenantContext, @Input('query') q: QuoteListQuery) {
    return this.quotes.list(t, q);
  }

  @Contract(quoteRoutes.create)
  create(@Tenant() t: TenantContext, @Input('body') body: CreateQuoteInput) {
    return this.quotes.create(t, body);
  }

  @Contract(quoteRoutes.get)
  get(@Tenant() t: TenantContext, @Input('params') p: Params) {
    return this.quotes.get(t, p.quoteId);
  }

  @Contract(quoteRoutes.update)
  update(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: UpdateQuoteInput,
  ) {
    return this.quotes.update(t, p.quoteId, body);
  }

  @Contract(quoteRoutes.void)
  void(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: VoidQuoteInput,
  ) {
    return this.quotes.void(t, p.quoteId, body);
  }
}
