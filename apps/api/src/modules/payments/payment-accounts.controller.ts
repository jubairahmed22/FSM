import { Controller, Inject } from '@nestjs/common';
import { paymentAccountRoutes } from '@fsm/contracts';
import { Contract } from '../../common/contract.js';
import { Tenant, type TenantContext } from '../../common/request-auth.js';
import { PaymentAccountsService } from './payment-accounts.service.js';

@Controller()
export class PaymentAccountsController {
  constructor(@Inject(PaymentAccountsService) private readonly accounts: PaymentAccountsService) {}

  @Contract(paymentAccountRoutes.get)
  get(@Tenant() tenant: TenantContext) {
    return this.accounts.get(tenant);
  }

  @Contract(paymentAccountRoutes.onboarding)
  onboarding(@Tenant() tenant: TenantContext) {
    return this.accounts.onboarding(tenant);
  }

  @Contract(paymentAccountRoutes.refresh)
  refresh(@Tenant() tenant: TenantContext) {
    return this.accounts.refresh(tenant);
  }
}
