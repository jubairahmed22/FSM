import { Controller, Inject } from '@nestjs/common';
import {
  customFieldRoutes,
  type CreateCustomFieldInput,
  type UpdateCustomFieldInput,
} from '@fsm/contracts';
import type { CustomFieldEntity } from '@fsm/domain';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { CustomFieldsService } from './custom-fields.service.js';

@Controller()
export class CustomFieldsController {
  constructor(@Inject(CustomFieldsService) private readonly fields: CustomFieldsService) {}

  @Contract(customFieldRoutes.list)
  list(
    @Tenant() t: TenantContext,
    @Input('query') q: { entity?: CustomFieldEntity; status: 'active' | 'archived' | 'all' },
  ) {
    return this.fields.list(t, q);
  }

  @Contract(customFieldRoutes.create)
  create(@Tenant() t: TenantContext, @Input('body') body: CreateCustomFieldInput) {
    return this.fields.create(t, body);
  }

  @Contract(customFieldRoutes.update)
  update(
    @Tenant() t: TenantContext,
    @Input('params') p: { fieldId: string },
    @Input('body') body: UpdateCustomFieldInput,
  ) {
    return this.fields.update(t, p.fieldId, body);
  }
}
