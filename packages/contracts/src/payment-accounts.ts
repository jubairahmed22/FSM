import { z } from 'zod';
import { PAYMENT_ACCOUNT_STATUSES, PAYMENT_PROVIDERS } from '@fsm/domain';
import { defineRoute } from './route.js';

const Instant = z.iso.datetime({ offset: true });
const manage = { kind: 'organization', permission: 'organization.settings.manage' } as const;

/**
 * D-4: the business's own Stripe account, which customers' online payments go to. The app keeps
 * only Stripe's account id and status; bank and identity details stay with Stripe.
 */
export const PaymentAccountSchema = z
  .object({
    /** The configured provider; null when online payments are off for this installation. */
    provider: z.enum(PAYMENT_PROVIDERS).nullable(),
    /** False for providers that need no account of the business's own (the sandbox). */
    required: z.boolean(),
    connected: z.boolean(),
    status: z.enum(PAYMENT_ACCOUNT_STATUSES).nullable(),
    /** What the provider still needs, for the office. */
    detail: z.string(),
    checkedAt: Instant.nullable(),
  })
  .meta({ id: 'PaymentAccount' });

export const PaymentAccountLinkSchema = z
  .object({
    /** A one-time link to Stripe's hosted onboarding; open it straight away. */
    url: z.url(),
  })
  .meta({ id: 'PaymentAccountLink' });

export type PaymentAccount = z.infer<typeof PaymentAccountSchema>;
export type PaymentAccountLink = z.infer<typeof PaymentAccountLinkSchema>;

export const paymentAccountRoutes = {
  get: defineRoute({
    operationId: 'getPaymentAccount',
    method: 'get',
    path: '/payment-account',
    summary: 'The business’s own account at the payment provider, and whether it can take payments',
    tags: ['Payments'],
    access: manage,
    responses: { 200: PaymentAccountSchema },
  }),
  onboarding: defineRoute({
    operationId: 'startPaymentAccountOnboarding',
    method: 'post',
    path: '/payment-account/onboarding',
    summary:
      'Connects a Stripe account if there is none, then returns a link to Stripe’s hosted onboarding',
    tags: ['Payments'],
    access: manage,
    responses: { 200: PaymentAccountLinkSchema },
    errors: [404, 503],
  }),
  refresh: defineRoute({
    operationId: 'refreshPaymentAccount',
    method: 'post',
    path: '/payment-account/refresh',
    summary: 'Asks the provider again whether the account can take payments',
    tags: ['Payments'],
    access: manage,
    responses: { 200: PaymentAccountSchema },
    errors: [404, 503],
  }),
};
