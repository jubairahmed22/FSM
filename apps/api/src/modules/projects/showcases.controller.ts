import { Controller, Inject } from '@nestjs/common';
import {
  showcaseRoutes,
  type AddShowcaseItemInput,
  type CreateShowcaseInput,
  type RecordShowcaseConsentInput,
  type ShowcaseListQuery,
  type UpdateShowcaseInput,
  type UpdateShowcaseItemInput,
  type UpdatePortfolioInput,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { PortfolioService } from './portfolio.service.js';
import { ShowcasesService } from './showcases.service.js';

type ShowcaseParams = { showcaseId: string };
type ItemParams = { showcaseId: string; itemId: string };

/** VIS-029: showcases of project photos and their public page. */
@Controller()
export class ShowcasesController {
  constructor(
    @Inject(ShowcasesService) private readonly showcases: ShowcasesService,
    @Inject(PortfolioService) private readonly portfolio: PortfolioService,
  ) {}

  @Contract(showcaseRoutes.list)
  list(@Tenant() t: TenantContext, @Input('query') q: ShowcaseListQuery) {
    return this.showcases.list(t, q);
  }

  @Contract(showcaseRoutes.create)
  create(@Tenant() t: TenantContext, @Input('body') body: CreateShowcaseInput) {
    return this.showcases.create(t, body);
  }

  @Contract(showcaseRoutes.get)
  get(@Tenant() t: TenantContext, @Input('params') p: ShowcaseParams) {
    return this.showcases.get(t, p.showcaseId);
  }

  @Contract(showcaseRoutes.update)
  update(
    @Tenant() t: TenantContext,
    @Input('params') p: ShowcaseParams,
    @Input('body') body: UpdateShowcaseInput,
  ) {
    return this.showcases.update(t, p.showcaseId, body);
  }

  @Contract(showcaseRoutes.recordConsent)
  recordConsent(
    @Tenant() t: TenantContext,
    @Input('params') p: ShowcaseParams,
    @Input('body') body: RecordShowcaseConsentInput,
  ) {
    return this.showcases.recordConsent(t, p.showcaseId, body);
  }

  @Contract(showcaseRoutes.addItem)
  addItem(
    @Tenant() t: TenantContext,
    @Input('params') p: ShowcaseParams,
    @Input('body') body: AddShowcaseItemInput,
  ) {
    return this.showcases.addItem(t, p.showcaseId, body);
  }

  @Contract(showcaseRoutes.updateItem)
  updateItem(
    @Tenant() t: TenantContext,
    @Input('params') p: ItemParams,
    @Input('body') body: UpdateShowcaseItemInput,
  ) {
    return this.showcases.updateItem(t, p.showcaseId, p.itemId, body);
  }

  @Contract(showcaseRoutes.removeItem)
  removeItem(@Tenant() t: TenantContext, @Input('params') p: ItemParams) {
    return this.showcases.removeItem(t, p.showcaseId, p.itemId);
  }

  @Contract(showcaseRoutes.publish)
  publish(
    @Tenant() t: TenantContext,
    @Input('params') p: ShowcaseParams,
    @Input('body') body: { version: number },
  ) {
    return this.showcases.publish(t, p.showcaseId, body.version);
  }

  @Contract(showcaseRoutes.unpublish)
  unpublish(
    @Tenant() t: TenantContext,
    @Input('params') p: ShowcaseParams,
    @Input('body') body: { version: number },
  ) {
    return this.showcases.unpublish(t, p.showcaseId, body.version);
  }

  @Contract(showcaseRoutes.publicView)
  publicView(@Input('body') body: { token: string }) {
    return this.showcases.publicView(body.token);
  }

  @Contract(showcaseRoutes.getPortfolio)
  getPortfolio(@Tenant() t: TenantContext) {
    return this.portfolio.get(t);
  }

  @Contract(showcaseRoutes.updatePortfolio)
  updatePortfolio(@Tenant() t: TenantContext, @Input('body') body: UpdatePortfolioInput) {
    return this.portfolio.update(t, body);
  }

  @Contract(showcaseRoutes.rotatePortfolioLink)
  rotatePortfolioLink(@Tenant() t: TenantContext, @Input('body') body: { version: number }) {
    return this.portfolio.rotateLink(t, body.version);
  }

  @Contract(showcaseRoutes.publicPortfolio)
  publicPortfolio(@Input('body') body: { token: string }) {
    return this.portfolio.publicView(body.token);
  }
}
