import { Controller, Inject } from '@nestjs/common';
import { reviewRequestRoutes } from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { ReviewRequestsService } from './review-requests.service.js';

@Controller()
export class ReviewRequestsController {
  constructor(@Inject(ReviewRequestsService) private readonly reviews: ReviewRequestsService) {}

  @Contract(reviewRequestRoutes.get)
  get(@Tenant() t: TenantContext, @Input('params') p: { jobId: string }) {
    return this.reviews.get(t, p.jobId);
  }

  @Contract(reviewRequestRoutes.send)
  send(@Tenant() t: TenantContext, @Input('params') p: { jobId: string }) {
    return this.reviews.send(t, p.jobId);
  }
}
