import { Controller, Inject } from '@nestjs/common';
import {
  fieldRoutes,
  type FieldActionInput,
  type FieldChecklistAnswerInput,
  type FieldChecklistSubmitInput,
  type FieldSignatureInput,
  type FieldNoteInput,
  type FieldVisitListQuery,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { FieldService } from './field.service.js';

type VisitParams = { visitId: string };

@Controller()
export class FieldController {
  constructor(@Inject(FieldService) private readonly field: FieldService) {}

  @Contract(fieldRoutes.visits)
  visits(@Tenant() t: TenantContext, @Input('query') q: FieldVisitListQuery) {
    return this.field.list(t, q);
  }

  @Contract(fieldRoutes.visit)
  visit(@Tenant() t: TenantContext, @Input('params') p: VisitParams) {
    return this.field.get(t, p.visitId);
  }

  @Contract(fieldRoutes.action)
  action(
    @Tenant() t: TenantContext,
    @Input('params') p: VisitParams,
    @Input('body') body: FieldActionInput,
  ) {
    return this.field.action(t, p.visitId, body);
  }

  @Contract(fieldRoutes.note)
  note(
    @Tenant() t: TenantContext,
    @Input('params') p: VisitParams,
    @Input('body') body: FieldNoteInput,
  ) {
    return this.field.note(t, p.visitId, body);
  }

  @Contract(fieldRoutes.checklistAnswer)
  checklistAnswer(
    @Tenant() t: TenantContext,
    @Input('params') p: VisitParams,
    @Input('body') body: FieldChecklistAnswerInput,
  ) {
    return this.field.checklistAnswer(t, p.visitId, body);
  }

  @Contract(fieldRoutes.checklistSubmit)
  checklistSubmit(
    @Tenant() t: TenantContext,
    @Input('params') p: VisitParams,
    @Input('body') body: FieldChecklistSubmitInput,
  ) {
    return this.field.checklistSubmit(t, p.visitId, body);
  }

  @Contract(fieldRoutes.signature)
  signature(
    @Tenant() t: TenantContext,
    @Input('params') p: VisitParams,
    @Input('body') body: FieldSignatureInput,
  ) {
    return this.field.signature(t, p.visitId, body);
  }
}
