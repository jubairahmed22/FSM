import { Controller, Inject } from '@nestjs/common';
import {
  invoiceRoutes,
  type CreateInvoiceInput,
  type CreateJobInvoiceInput,
  type InvoiceListQuery,
  type IssueInvoiceInput,
  type CreateCreditNoteInput,
  type RecordPaymentInput,
  type RecordRefundInput,
  type DecideRefundInput,
  type ShareInvoiceInput,
  type UpdateInvoiceInput,
  type VoidInvoiceInput,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { InvoiceSharingService } from './invoice-sharing.service.js';
import { InvoicesService } from './invoices.service.js';

type Params = { invoiceId: string };

@Controller()
export class InvoicesController {
  constructor(
    @Inject(InvoicesService) private readonly invoices: InvoicesService,
    @Inject(InvoiceSharingService) private readonly sharing: InvoiceSharingService,
  ) {}

  @Contract(invoiceRoutes.list)
  list(@Tenant() t: TenantContext, @Input('query') q: InvoiceListQuery) {
    return this.invoices.list(t, q);
  }

  @Contract(invoiceRoutes.create)
  create(@Tenant() t: TenantContext, @Input('body') body: CreateInvoiceInput) {
    return this.invoices.create(t, body);
  }

  @Contract(invoiceRoutes.createFromJob)
  createFromJob(
    @Tenant() t: TenantContext,
    @Input('params') p: { jobId: string },
    @Input('body') body: CreateJobInvoiceInput,
  ) {
    return this.invoices.createFromJob(t, p.jobId, body);
  }

  @Contract(invoiceRoutes.get)
  get(@Tenant() t: TenantContext, @Input('params') p: Params) {
    return this.invoices.get(t, p.invoiceId);
  }

  @Contract(invoiceRoutes.update)
  update(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: UpdateInvoiceInput,
  ) {
    return this.invoices.update(t, p.invoiceId, body);
  }

  @Contract(invoiceRoutes.document)
  document(@Tenant() t: TenantContext, @Input('params') p: Params) {
    return this.sharing.document(t, p.invoiceId);
  }

  @Contract(invoiceRoutes.pdf)
  pdf(@Tenant() t: TenantContext, @Input('params') p: Params) {
    return this.sharing.pdfFor(t, p.invoiceId);
  }

  @Contract(invoiceRoutes.issue)
  issue(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: IssueInvoiceInput,
  ) {
    return this.sharing.issue(t, p.invoiceId, body);
  }

  @Contract(invoiceRoutes.share)
  share(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: ShareInvoiceInput,
  ) {
    return this.sharing.share(t, p.invoiceId, body);
  }

  @Contract(invoiceRoutes.revokeLink)
  revokeLink(@Tenant() t: TenantContext, @Input('params') p: Params) {
    return this.sharing.revokeLink(t, p.invoiceId);
  }

  @Contract(invoiceRoutes.void)
  void(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: VoidInvoiceInput,
  ) {
    return this.invoices.void(t, p.invoiceId, body);
  }

  @Contract(invoiceRoutes.recordPayment)
  recordPayment(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: RecordPaymentInput,
  ) {
    return this.invoices.recordPayment(t, p.invoiceId, body);
  }

  @Contract(invoiceRoutes.recordRefund)
  recordRefund(
    @Tenant() t: TenantContext,
    @Input('params') p: { invoiceId: string; paymentId: string },
    @Input('body') body: RecordRefundInput,
  ) {
    return this.invoices.recordRefund(t, p.invoiceId, p.paymentId, body);
  }

  @Contract(invoiceRoutes.previewRefund)
  previewRefund(
    @Tenant() t: TenantContext,
    @Input('params') p: { invoiceId: string; paymentId: string },
  ) {
    return this.invoices.previewRefund(t, p.invoiceId, p.paymentId);
  }

  @Contract(invoiceRoutes.approveRefund)
  approveRefund(
    @Tenant() t: TenantContext,
    @Input('params') p: { invoiceId: string; requestId: string },
    @Input('body') body: DecideRefundInput,
  ) {
    return this.invoices.approveRefund(t, p.invoiceId, p.requestId, body);
  }

  @Contract(invoiceRoutes.rejectRefund)
  rejectRefund(
    @Tenant() t: TenantContext,
    @Input('params') p: { invoiceId: string; requestId: string },
    @Input('body') body: DecideRefundInput,
  ) {
    return this.invoices.rejectRefund(t, p.invoiceId, p.requestId, body);
  }

  @Contract(invoiceRoutes.checkRefund)
  checkRefund(
    @Tenant() t: TenantContext,
    @Input('params') p: { invoiceId: string; requestId: string },
  ) {
    return this.invoices.checkRefund(t, p.invoiceId, p.requestId);
  }

  @Contract(invoiceRoutes.createCreditNote)
  createCreditNote(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: CreateCreditNoteInput,
  ) {
    return this.invoices.createCreditNote(t, p.invoiceId, body);
  }

  @Contract(invoiceRoutes.publicView)
  publicView(@Input('body') body: { token: string }) {
    return this.sharing.publicView(body.token);
  }

  @Contract(invoiceRoutes.publicPdf)
  publicPdf(@Input('body') body: { token: string }) {
    return this.sharing.publicPdf(body.token);
  }
}
