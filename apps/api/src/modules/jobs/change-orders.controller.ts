import { Controller, Inject } from '@nestjs/common';
import {
  changeOrderRoutes,
  type CreateChangeOrderInput,
  type DecideChangeOrderInput,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { ChangeOrdersService } from './change-orders.service.js';

@Controller()
export class ChangeOrdersController {
  constructor(@Inject(ChangeOrdersService) private readonly changeOrders: ChangeOrdersService) {}

  @Contract(changeOrderRoutes.list)
  list(@Tenant() t: TenantContext, @Input('params') p: { jobId: string }) {
    return this.changeOrders.list(t, p.jobId);
  }

  @Contract(changeOrderRoutes.create)
  create(
    @Tenant() t: TenantContext,
    @Input('params') p: { jobId: string },
    @Input('body') body: CreateChangeOrderInput,
  ) {
    return this.changeOrders.create(t, p.jobId, body);
  }

  @Contract(changeOrderRoutes.decide)
  decide(
    @Tenant() t: TenantContext,
    @Input('params') p: { jobId: string; changeOrderId: string },
    @Input('body') body: DecideChangeOrderInput,
  ) {
    return this.changeOrders.decide(t, p.jobId, p.changeOrderId, body);
  }
}
