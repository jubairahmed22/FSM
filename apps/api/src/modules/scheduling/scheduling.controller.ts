import { Controller, Inject } from '@nestjs/common';
import {
  schedulingRoutes,
  type AvailabilityListQuery,
  type CancelAvailabilityBlockInput,
  type ConflictCheckInput,
  type CreateAvailabilityBlockInput,
  type ScheduleQuery,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { SchedulingService } from './scheduling.service.js';

@Controller()
export class SchedulingController {
  constructor(@Inject(SchedulingService) private readonly scheduling: SchedulingService) {}

  @Contract(schedulingRoutes.schedule)
  schedule(@Tenant() t: TenantContext, @Input('query') q: ScheduleQuery) {
    return this.scheduling.schedule(t, q);
  }

  @Contract(schedulingRoutes.queue)
  queue(@Tenant() t: TenantContext) {
    return this.scheduling.queue(t);
  }

  @Contract(schedulingRoutes.check)
  check(@Tenant() t: TenantContext, @Input('body') body: ConflictCheckInput) {
    return this.scheduling.check(t, body);
  }

  @Contract(schedulingRoutes.listBlocks)
  listBlocks(@Tenant() t: TenantContext, @Input('query') q: AvailabilityListQuery) {
    return this.scheduling.listBlocks(t, q);
  }

  @Contract(schedulingRoutes.createBlock)
  createBlock(@Tenant() t: TenantContext, @Input('body') body: CreateAvailabilityBlockInput) {
    return this.scheduling.createBlock(t, body);
  }

  @Contract(schedulingRoutes.cancelBlock)
  cancelBlock(
    @Tenant() t: TenantContext,
    @Input('params') p: { blockId: string },
    @Input('body') body: CancelAvailabilityBlockInput,
  ) {
    return this.scheduling.cancelBlock(t, p.blockId, body);
  }
}
