import { Controller, Inject } from '@nestjs/common';
import {
  requestRoutes,
  type ChangeRequestStatusInput,
  type CreateRequestInput,
  type RequestListQuery,
  type UpdateRequestInput,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { RequestsService } from './requests.service.js';

type Params = { requestId: string };

/** /requests/counts is declared before /requests/{requestId} so it matches first. */
@Controller()
export class RequestsController {
  constructor(@Inject(RequestsService) private readonly requests: RequestsService) {}

  @Contract(requestRoutes.list)
  list(@Tenant() t: TenantContext, @Input('query') q: RequestListQuery) {
    return this.requests.list(t, q);
  }

  @Contract(requestRoutes.counts)
  counts(@Tenant() t: TenantContext) {
    return this.requests.counts(t);
  }

  @Contract(requestRoutes.create)
  create(@Tenant() t: TenantContext, @Input('body') body: CreateRequestInput) {
    return this.requests.create(t, body);
  }

  @Contract(requestRoutes.get)
  get(@Tenant() t: TenantContext, @Input('params') p: Params) {
    return this.requests.get(t, p.requestId);
  }

  @Contract(requestRoutes.update)
  update(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: UpdateRequestInput,
  ) {
    return this.requests.update(t, p.requestId, body);
  }

  @Contract(requestRoutes.changeStatus)
  changeStatus(
    @Tenant() t: TenantContext,
    @Input('params') p: Params,
    @Input('body') body: ChangeRequestStatusInput,
  ) {
    return this.requests.changeStatus(t, p.requestId, body);
  }
}
