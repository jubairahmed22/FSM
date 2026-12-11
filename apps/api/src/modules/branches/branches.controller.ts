import { Controller, Inject } from '@nestjs/common';
import { branchRoutes, type CreateBranchInput, type UpdateBranchInput } from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { BranchesService } from './branches.service.js';

@Controller()
export class BranchesController {
  constructor(@Inject(BranchesService) private readonly branches: BranchesService) {}

  @Contract(branchRoutes.list)
  list(@Tenant() t: TenantContext, @Input('query') q: { status: 'active' | 'archived' | 'all' }) {
    return this.branches.list(t, q.status);
  }

  @Contract(branchRoutes.create)
  create(@Tenant() t: TenantContext, @Input('body') body: CreateBranchInput) {
    return this.branches.create(t, body);
  }

  @Contract(branchRoutes.update)
  update(
    @Tenant() t: TenantContext,
    @Input('params') p: { branchId: string },
    @Input('body') body: UpdateBranchInput,
  ) {
    return this.branches.update(t, p.branchId, body);
  }
}
