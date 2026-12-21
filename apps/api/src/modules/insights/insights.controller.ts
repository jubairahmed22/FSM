import { Controller, Inject } from '@nestjs/common';
import {
  type AttentionQuery,
  insightRoutes,
  type DashboardQuery,
  type InvoiceReportQuery,
  type JobReportQuery,
  type QuoteReportQuery,
  type RequestReportQuery,
  type VisitReportQuery,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { InsightsService } from './insights.service.js';

@Controller()
export class InsightsController {
  constructor(@Inject(InsightsService) private readonly insights: InsightsService) {}

  @Contract(insightRoutes.attention)
  attention(@Tenant() t: TenantContext, @Input('query') q: AttentionQuery) {
    return this.insights.attention(t, q);
  }

  @Contract(insightRoutes.dashboard)
  dashboard(@Tenant() t: TenantContext, @Input('query') q: DashboardQuery) {
    return this.insights.dashboard(t, q);
  }

  @Contract(insightRoutes.visits)
  visits(@Tenant() t: TenantContext, @Input('query') q: VisitReportQuery) {
    return this.insights.visits(t, q);
  }

  @Contract(insightRoutes.exportVisits)
  exportVisits(@Tenant() t: TenantContext, @Input('query') q: VisitReportQuery) {
    return this.insights.export(t, 'visits', q);
  }

  @Contract(insightRoutes.jobs)
  jobs(@Tenant() t: TenantContext, @Input('query') q: JobReportQuery) {
    return this.insights.jobs(t, q);
  }

  @Contract(insightRoutes.exportJobs)
  exportJobs(@Tenant() t: TenantContext, @Input('query') q: JobReportQuery) {
    return this.insights.export(t, 'jobs', q);
  }

  @Contract(insightRoutes.quotes)
  quotes(@Tenant() t: TenantContext, @Input('query') q: QuoteReportQuery) {
    return this.insights.quotes(t, q);
  }

  @Contract(insightRoutes.exportQuotes)
  exportQuotes(@Tenant() t: TenantContext, @Input('query') q: QuoteReportQuery) {
    return this.insights.export(t, 'quotes', q);
  }

  @Contract(insightRoutes.requests)
  requests(@Tenant() t: TenantContext, @Input('query') q: RequestReportQuery) {
    return this.insights.requests(t, q);
  }

  @Contract(insightRoutes.exportRequests)
  exportRequests(@Tenant() t: TenantContext, @Input('query') q: RequestReportQuery) {
    return this.insights.export(t, 'requests', q);
  }

  @Contract(insightRoutes.invoices)
  invoices(@Tenant() t: TenantContext, @Input('query') q: InvoiceReportQuery) {
    return this.insights.invoices(t, q);
  }

  @Contract(insightRoutes.exportInvoices)
  exportInvoices(@Tenant() t: TenantContext, @Input('query') q: InvoiceReportQuery) {
    return this.insights.export(t, 'invoices', q);
  }
}
