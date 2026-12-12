import { Controller, Inject } from '@nestjs/common';
import {
  reportRoutes,
  type AddReportPhotosInput,
  type CreateReportInput,
  type SignReportRevisionInput,
  type UpdateReportInput,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { ReportsService } from './reports.service.js';

type ReportParams = { reportId: string };
type RevisionParams = { reportId: string; revision: number };

@Controller()
export class ReportsController {
  constructor(@Inject(ReportsService) private readonly reports: ReportsService) {}

  @Contract(reportRoutes.list)
  list(@Tenant() t: TenantContext, @Input('params') p: { projectId: string }) {
    return this.reports.list(t, p.projectId);
  }

  @Contract(reportRoutes.create)
  create(
    @Tenant() t: TenantContext,
    @Input('params') p: { projectId: string },
    @Input('body') body: CreateReportInput,
  ) {
    return this.reports.create(t, p.projectId, body);
  }

  @Contract(reportRoutes.get)
  get(@Tenant() t: TenantContext, @Input('params') p: ReportParams) {
    return this.reports.get(t, p.reportId);
  }

  @Contract(reportRoutes.addPhotos)
  addPhotos(
    @Tenant() t: TenantContext,
    @Input('params') p: ReportParams,
    @Input('body') body: AddReportPhotosInput,
  ) {
    return this.reports.addPhotos(t, p.reportId, body);
  }

  @Contract(reportRoutes.update)
  update(
    @Tenant() t: TenantContext,
    @Input('params') p: ReportParams,
    @Input('body') body: UpdateReportInput,
  ) {
    return this.reports.update(t, p.reportId, body);
  }

  @Contract(reportRoutes.generate)
  generate(
    @Tenant() t: TenantContext,
    @Input('params') p: ReportParams,
    @Input('body') body: { version: number },
  ) {
    return this.reports.generate(t, p.reportId, body.version);
  }

  @Contract(reportRoutes.revision)
  revision(@Tenant() t: TenantContext, @Input('params') p: RevisionParams) {
    return this.reports.revision(t, p.reportId, p.revision);
  }

  @Contract(reportRoutes.pdf)
  pdf(@Tenant() t: TenantContext, @Input('params') p: RevisionParams) {
    return this.reports.pdf(t, p.reportId, p.revision);
  }

  @Contract(reportRoutes.approve)
  approve(@Tenant() t: TenantContext, @Input('params') p: RevisionParams) {
    return this.reports.approve(t, p.reportId, p.revision);
  }

  @Contract(reportRoutes.sign)
  sign(
    @Tenant() t: TenantContext,
    @Input('params') p: RevisionParams,
    @Input('body') body: SignReportRevisionInput,
  ) {
    return this.reports.sign(t, p.reportId, p.revision, body);
  }

  @Contract(reportRoutes.revoke)
  revoke(
    @Tenant() t: TenantContext,
    @Input('params') p: RevisionParams,
    @Input('body') body: { reason: string },
  ) {
    return this.reports.revoke(t, p.reportId, p.revision, body.reason);
  }
}
