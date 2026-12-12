import { Controller, Inject } from '@nestjs/common';
import {
  jobRoutes,
  type AssignInput,
  type UpdateTimeEntryInput,
  type CancelVisitInput,
  type CreateVisitSeriesInput,
  type EndVisitSeriesInput,
  type UpdateVisitSeriesInput,
  type ConvertQuoteInput,
  type CreateJobInput,
  type CreateVisitInput,
  type JobActionInput,
  type SetJobCustomStatusInput,
  type JobListQuery,
  type UpdateJobInput,
  type UpdateVisitInput,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { JobsService } from './jobs.service.js';

type Params = { jobId: string };
type VisitParams = { visitId: string };

@Controller()
export class JobsController {
  constructor(@Inject(JobsService) private readonly jobs: JobsService) {}

  @Contract(jobRoutes.list)
  list(@Tenant() t: TenantContext, @Input('query') q: JobListQuery) {
    return this.jobs.list(t, q);
  }

  @Contract(jobRoutes.create)
  create(@Tenant() t: TenantContext, @Input('body') body: CreateJobInput) {
    return this.jobs.create(t, body);
  }

  @Contract(jobRoutes.get)
  get(@Tenant() t: TenantContext, @Input('params') p: Params) {
    return this.jobs.get(t, p.jobId);
  }

  @Contract(jobRoutes.update)
  update(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: UpdateJobInput,
  ) {
    return this.jobs.update(t, p.jobId, body);
  }

  @Contract(jobRoutes.action)
  action(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: JobActionInput,
  ) {
    return this.jobs.action(t, p.jobId, body);
  }

  @Contract(jobRoutes.setCustomStatus)
  setCustomStatus(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: SetJobCustomStatusInput,
  ) {
    return this.jobs.setCustomStatus(t, p.jobId, body);
  }

  @Contract(jobRoutes.convertQuote)
  convertQuote(
    @Tenant() t: TenantContext,
    @Input('params') p: { quoteId: string },
    @Input('body') body: ConvertQuoteInput,
  ) {
    return this.jobs.convertQuote(t, p.quoteId, body);
  }

  @Contract(jobRoutes.createVisit)
  createVisit(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: CreateVisitInput,
  ) {
    return this.jobs.createVisit(t, p.jobId, body);
  }

  @Contract(jobRoutes.updateVisit)
  updateVisit(
    @Tenant() t: TenantContext,
    @Input('params') p: VisitParams,
    @Input('body') body: UpdateVisitInput,
  ) {
    return this.jobs.updateVisit(t, p.visitId, body);
  }

  @Contract(jobRoutes.cancelVisit)
  cancelVisit(
    @Tenant() t: TenantContext,
    @Input('params') p: VisitParams,
    @Input('body') body: CancelVisitInput,
  ) {
    return this.jobs.cancelVisit(t, p.visitId, body);
  }

  @Contract(jobRoutes.createVisitSeries)
  createVisitSeries(
    @Tenant() t: TenantContext,
    @Input('params') p: { jobId: string },
    @Input('body') body: CreateVisitSeriesInput,
  ) {
    return this.jobs.createVisitSeries(t, p.jobId, body);
  }

  @Contract(jobRoutes.updateVisitSeries)
  updateVisitSeries(
    @Tenant() t: TenantContext,
    @Input('params') p: { seriesId: string },
    @Input('body') body: UpdateVisitSeriesInput,
  ) {
    return this.jobs.updateVisitSeries(t, p.seriesId, body);
  }

  @Contract(jobRoutes.endVisitSeries)
  endVisitSeries(
    @Tenant() t: TenantContext,
    @Input('params') p: { seriesId: string },
    @Input('body') body: EndVisitSeriesInput,
  ) {
    return this.jobs.endVisitSeries(t, p.seriesId, body);
  }

  @Contract(jobRoutes.suggestTechnicians)
  suggestTechnicians(@Tenant() t: TenantContext, @Input('params') p: VisitParams) {
    return this.jobs.suggestTechnicians(t, p.visitId);
  }

  @Contract(jobRoutes.assign)
  assign(
    @Tenant() t: TenantContext,
    @Input('params') p: VisitParams,
    @Input('body') body: AssignInput,
  ) {
    return this.jobs.assign(t, p.visitId, body);
  }

  @Contract(jobRoutes.unassign)
  unassign(@Tenant() t: TenantContext, @Input('params') p: VisitParams & { userId: string }) {
    return this.jobs.unassign(t, p.visitId, p.userId);
  }

  @Contract(jobRoutes.updateTimeEntry)
  updateTimeEntry(
    @Tenant() t: TenantContext,
    @Input('params') p: { timeEntryId: string },
    @Input('body') body: UpdateTimeEntryInput,
  ) {
    return this.jobs.updateTimeEntry(t, p.timeEntryId, body);
  }

  @Contract(jobRoutes.assignees)
  assignees(@Tenant() t: TenantContext) {
    return this.jobs.assignees(t);
  }
}
