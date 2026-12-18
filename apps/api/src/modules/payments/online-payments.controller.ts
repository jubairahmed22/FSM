import { Controller, Inject, Req } from '@nestjs/common';
import type { Request } from 'express';
import { onlinePaymentRoutes, type CompleteSandboxCheckoutInput } from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Input } from '../../common/contract.interceptor.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { OnlinePaymentsService } from './online-payments.service.js';

type RawBodyRequest = Request & { rawBody?: Buffer };

@Controller()
export class OnlinePaymentsController {
  constructor(@Inject(OnlinePaymentsService) private readonly payments: OnlinePaymentsService) {}

  @Contract(onlinePaymentRoutes.list)
  list(@Tenant() tenant: TenantContext, @Input('params') p: { invoiceId: string }) {
    return this.payments.list(tenant, p.invoiceId);
  }

  @Contract(onlinePaymentRoutes.check)
  check(
    @Tenant() tenant: TenantContext,
    @Input('params') p: { invoiceId: string; paymentId: string },
  ) {
    return this.payments.check(tenant, p.invoiceId, p.paymentId);
  }

  @Contract(onlinePaymentRoutes.start)
  start(@Input('body') body: { token: string }) {
    return this.payments.start(body.token);
  }

  @Contract(onlinePaymentRoutes.status)
  status(@Input('body') body: { token: string; paymentId: string }) {
    return this.payments.status(body.token, body.paymentId);
  }

  /** The signature is checked over the exact bytes received, kept by the JSON parser. */
  @Contract(onlinePaymentRoutes.providerEvent)
  providerEvent(@Input('params') p: { provider: string }, @Req() req: RawBodyRequest) {
    return this.payments.receive(p.provider, req.rawBody, req.headers);
  }

  @Contract(onlinePaymentRoutes.sandboxCheckout)
  sandboxCheckout(@Input('body') body: { reference: string }) {
    return this.payments.sandboxView(body.reference);
  }

  @Contract(onlinePaymentRoutes.sandboxComplete)
  sandboxComplete(@Input('body') body: CompleteSandboxCheckoutInput) {
    return this.payments.sandboxComplete(body);
  }
}
