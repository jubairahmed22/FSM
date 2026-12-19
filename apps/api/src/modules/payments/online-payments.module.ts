import { createHmac } from 'node:crypto';
import { Global, Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config.js';
import { OnlinePaymentsController } from './online-payments.controller.js';
import { OnlinePaymentsService } from './online-payments.service.js';
import { PAYMENT_PROVIDER, type PaymentProviderAdapter } from './payment-provider.js';
import { PaymentAccountsController } from './payment-accounts.controller.js';
import { PaymentAccountsService } from './payment-accounts.service.js';
import { RefundsService } from './refunds.service.js';
import { SandboxPaymentProvider } from './sandbox-provider.js';
import { StripePaymentProvider, type StripeProviderOptions } from './stripe-provider.js';

/** The adapter for the configured provider (FIN-006); null when online payments are off. */
export function createPaymentProvider(config: AppConfig): PaymentProviderAdapter | null {
  switch (config.paymentProvider) {
    case 'sandbox':
      return new SandboxPaymentProvider(
        // A key of its own, derived so nothing new has to be configured for development.
        createHmac('sha256', config.authSecret).update('sandbox-payment-webhooks').digest('hex'),
        config.publicUrl,
      );
    case 'stripe':
      return new StripePaymentProvider({
        secretKey: config.stripe!.secretKey,
        webhookSecret: config.stripe!.webhookSecret,
        httpClient: config.stripe!.httpClient as StripeProviderOptions['httpClient'],
      });
    default:
      return null;
  }
}

@Global()
@Module({
  controllers: [OnlinePaymentsController, PaymentAccountsController],
  providers: [
    OnlinePaymentsService,
    PaymentAccountsService,
    RefundsService,
    { provide: PAYMENT_PROVIDER, useFactory: createPaymentProvider, inject: [APP_CONFIG] },
  ],
  exports: [PAYMENT_PROVIDER, PaymentAccountsService, RefundsService],
})
export class OnlinePaymentsModule {}
