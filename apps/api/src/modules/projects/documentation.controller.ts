import { Controller, Inject } from '@nestjs/common';
import {
  insightRoutes,
  type DocumentationQuery,
  type DocumentationVisitQuery,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { DocumentationService } from './documentation.service.js';

/** VIS-027: the documentation dashboard and its drill-down lists. */
@Controller()
export class DocumentationController {
  constructor(@Inject(DocumentationService) private readonly docs: DocumentationService) {}

  @Contract(insightRoutes.documentation)
  dashboard(@Tenant() t: TenantContext, @Input('query') q: DocumentationQuery) {
    return this.docs.dashboard(t, q);
  }

  @Contract(insightRoutes.documentationChecklists)
  checklists(@Tenant() t: TenantContext, @Input('query') q: DocumentationQuery) {
    return this.docs.checklists(t, q);
  }

  @Contract(insightRoutes.documentationVisits)
  visits(@Tenant() t: TenantContext, @Input('query') q: DocumentationVisitQuery) {
    return this.docs.visits(t, q);
  }
}
