import { Controller, Inject } from '@nestjs/common';
import {
  jobStatusRoutes,
  type CreateJobCustomStatusInput,
  type UpdateJobCustomStatusInput,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { JobStatusesService } from './job-statuses.service.js';

@Controller()
export class JobStatusesController {
  constructor(@Inject(JobStatusesService) private readonly statuses: JobStatusesService) {}

  @Contract(jobStatusRoutes.list)
  list(@Tenant() t: TenantContext) {
    return this.statuses.list(t);
  }

  @Contract(jobStatusRoutes.create)
  create(@Tenant() t: TenantContext, @Input('body') body: CreateJobCustomStatusInput) {
    return this.statuses.create(t, body);
  }

  @Contract(jobStatusRoutes.update)
  update(
    @Tenant() t: TenantContext,
    @Input('params') p: { statusId: string },
    @Input('body') body: UpdateJobCustomStatusInput,
  ) {
    return this.statuses.update(t, p.statusId, body);
  }
}
