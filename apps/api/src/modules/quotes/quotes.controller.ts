import { Controller, Inject } from '@nestjs/common';
import {
  quoteRoutes,
  type CreateQuoteInput,
  type PublicQuoteResponseInput,
  type RecordQuoteDepositInput,
  type ReviseQuoteInput,
  type SendQuoteInput,
  type ShareQuoteInput,
  type QuoteListQuery,
  type UpdateQuoteInput,
  type VoidQuoteInput,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { QuoteSharingService } from './quote-sharing.service.js';
import { QuotesService } from './quotes.service.js';

type Params = { quoteId: string };

@Controller()
export class QuotesController {
  constructor(
    @Inject(QuotesService) private readonly quotes: QuotesService,
    @Inject(QuoteSharingService) private readonly sharing: QuoteSharingService,
  ) {}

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

  @Contract(quoteRoutes.recordDeposit)
  recordDeposit(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: RecordQuoteDepositInput,
  ) {
    return this.quotes.recordDeposit(t, p.quoteId, body);
  }

  @Contract(quoteRoutes.removeDeposit)
  removeDeposit(@Tenant() t: TenantContext, @Input('params') p: Params) {
    return this.quotes.removeDeposit(t, p.quoteId);
  }

  @Contract(quoteRoutes.void)
  void(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: VoidQuoteInput,
  ) {
    return this.quotes.void(t, p.quoteId, body);
  }

  @Contract(quoteRoutes.preview)
  preview(@Tenant() t: TenantContext, @Input('params') p: Params) {
    return this.sharing.preview(t, p.quoteId);
  }

  @Contract(quoteRoutes.send)
  send(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: SendQuoteInput,
  ) {
    return this.sharing.send(t, p.quoteId, body);
  }

  @Contract(quoteRoutes.approveInternally)
  approveInternally(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: { version: number },
  ) {
    return this.sharing.approveInternally(t, p.quoteId, body.version);
  }

  @Contract(quoteRoutes.requestInternalApproval)
  requestInternalApproval(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: { version: number },
  ) {
    return this.sharing.requestInternalApproval(t, p.quoteId, body.version);
  }

  @Contract(quoteRoutes.share)
  share(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: ShareQuoteInput,
  ) {
    return this.sharing.share(t, p.quoteId, body);
  }

  @Contract(quoteRoutes.revokeLink)
  revokeLink(@Tenant() t: TenantContext, @Input('params') p: Params) {
    return this.sharing.revokeLink(t, p.quoteId);
  }

  @Contract(quoteRoutes.revise)
  revise(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: ReviseQuoteInput,
  ) {
    return this.sharing.revise(t, p.quoteId, body);
  }

  @Contract(quoteRoutes.listRevisions)
  listRevisions(@Tenant() t: TenantContext, @Input('params') p: Params) {
    return this.sharing.listRevisions(t, p.quoteId);
  }

  @Contract(quoteRoutes.getRevision)
  getRevision(@Tenant() t: TenantContext, @Input('params') p: Params & { revision: number }) {
    return this.sharing.getRevision(t, p.quoteId, p.revision);
  }

  @Contract(quoteRoutes.publicView)
  publicView(@Input('body') body: { token: string }) {
    return this.sharing.publicView(body.token);
  }

  @Contract(quoteRoutes.publicRespond)
  publicRespond(@Input('body') body: PublicQuoteResponseInput) {
    return this.sharing.publicRespond(body);
  }

  @Contract(quoteRoutes.previewPdf)
  previewPdf(@Tenant() t: TenantContext, @Input('params') p: Params) {
    return this.sharing.previewPdf(t, p.quoteId);
  }

  @Contract(quoteRoutes.revisionPdf)
  revisionPdf(@Tenant() t: TenantContext, @Input('params') p: Params & { revision: number }) {
    return this.sharing.revisionPdf(t, p.quoteId, p.revision);
  }

  @Contract(quoteRoutes.publicPdf)
  publicPdf(@Input('body') body: { token: string }) {
    return this.sharing.publicPdf(body.token);
  }
}
