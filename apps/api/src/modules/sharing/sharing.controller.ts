import { Controller, Inject } from '@nestjs/common';
import {
  shareRoutes,
  type CreateShareLinkInput,
  type PublicShareLookupInput,
  type PublicShareSignInput,
} from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { SharingService } from './sharing.service.js';

@Controller()
export class SharingController {
  constructor(@Inject(SharingService) private readonly sharing: SharingService) {}

  @Contract(shareRoutes.list)
  list(@Tenant() t: TenantContext, @Input('params') p: { projectId: string }) {
    return this.sharing.list(t, p.projectId);
  }

  @Contract(shareRoutes.create)
  create(
    @Tenant() t: TenantContext,
    @Input('params') p: { projectId: string },
    @Input('body') body: CreateShareLinkInput,
  ) {
    return this.sharing.create(t, p.projectId, body);
  }

  @Contract(shareRoutes.get)
  get(@Tenant() t: TenantContext, @Input('params') p: { linkId: string }) {
    return this.sharing.get(t, p.linkId);
  }

  @Contract(shareRoutes.revoke)
  revoke(@Tenant() t: TenantContext, @Input('params') p: { linkId: string }) {
    return this.sharing.revoke(t, p.linkId);
  }

  @Contract(shareRoutes.publicView)
  publicView(@Input('body') body: PublicShareLookupInput) {
    return this.sharing.publicView(body);
  }

  @Contract(shareRoutes.publicSign)
  publicSign(@Input('body') body: PublicShareSignInput) {
    return this.sharing.publicSign(body);
  }

  @Contract(shareRoutes.publicPdf)
  publicPdf(@Input('body') body: PublicShareLookupInput) {
    return this.sharing.publicPdf(body);
  }
}
