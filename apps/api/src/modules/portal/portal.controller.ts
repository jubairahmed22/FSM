import { Controller, Inject } from '@nestjs/common';
import { portalRoutes, type PortalSignInRequest } from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { PortalService } from './portal.service.js';

/** CUS-005: the customer portal's public endpoints. */
@Controller()
export class PortalController {
  constructor(@Inject(PortalService) private readonly portal: PortalService) {}

  @Contract(portalRoutes.info)
  info(@Input('params') p: { slug: string }) {
    return this.portal.info(p.slug);
  }

  @Contract(portalRoutes.requestSignIn)
  requestSignIn(@Input('params') p: { slug: string }, @Input('body') body: PortalSignInRequest) {
    return this.portal.requestSignIn(p.slug, body.email);
  }

  @Contract(portalRoutes.verify)
  verify(@Input('body') body: { token: string }) {
    return this.portal.verify(body.token);
  }

  @Contract(portalRoutes.overview)
  overview(@Input('body') body: { session: string }) {
    return this.portal.overview(body.session);
  }

  @Contract(portalRoutes.signOut)
  signOut(@Input('body') body: { session: string }) {
    return this.portal.signOut(body.session);
  }
}
