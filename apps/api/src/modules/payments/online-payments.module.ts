import { createHmac } from 'node:crypto';
import { Global, Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../../config.js';
import { OnlinePaymentsController } from './online-payments.controller.js';
import { OnlinePaymentsService } from './online-payments.service.js';
import { PAYMENT_PROVIDER, type PaymentProviderAdapter } from './payment-provider.js';
import { SandboxPaymentProvider } from './sandbox-provider.js';

/** The adapter for the configured provider (FIN-006); null when online payments are off. */
export function createPaymentProvider(config: AppConfig): PaymentProviderAdapter | null {
  switch (config.paymentProvider) {
    case 'sandbox':
      return new SandboxPaymentProvider(
        // A key of its own, derived so nothing new has to be configured for development.
        createHmac('sha256', config.authSecret).update('sandbox-payment-webhooks').digest('hex'),
        config.publicUrl,
      );
    default:
      return null;
  }
}

@Global()
@Module({
  controllers: [OnlinePaymentsController],
  providers: [
    OnlinePaymentsService,
    { provide: PAYMENT_PROVIDER, useFactory: createPaymentProvider, inject: [APP_CONFIG] },
  ],
  exports: [PAYMENT_PROVIDER],
})
export class OnlinePaymentsModule {}
