import { Controller, Inject } from '@nestjs/common';
import {
  requestFormRoutes,
  type CreateRequestFormInput,
  type PublicRequestSubmission,
  type UpdateRequestFormInput,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { RequestFormsService } from './request-forms.service.js';

@Controller()
export class RequestFormsController {
  constructor(@Inject(RequestFormsService) private readonly forms: RequestFormsService) {}

  @Contract(requestFormRoutes.list)
  list(@Tenant() t: TenantContext) {
    return this.forms.list(t);
  }

  @Contract(requestFormRoutes.create)
  create(@Tenant() t: TenantContext, @Input('body') body: CreateRequestFormInput) {
    return this.forms.create(t, body);
  }

  @Contract(requestFormRoutes.update)
  update(
    @Tenant() t: TenantContext,
    @Input('params') p: { formId: string },
    @Input('body') body: UpdateRequestFormInput,
  ) {
    return this.forms.update(t, p.formId, body);
  }

  @Contract(requestFormRoutes.publicGet)
  publicGet(@Input('params') p: { token: string }) {
    return this.forms.publicForm(p.token);
  }

  @Contract(requestFormRoutes.publicSubmit)
  publicSubmit(
    @Input('params') p: { token: string },
    @Input('body') body: PublicRequestSubmission,
  ) {
    return this.forms.submit(p.token, body);
  }
}
