import Stripe from 'stripe';
import type { OnlinePaymentStatus } from '@fsm/domain';
import {
  type CheckoutRequest,
  type PaymentProviderAdapter,
  type ProviderAccounts,
  type ProviderAccountState,
  type ProviderPaymentState,
  ProviderSignatureError,
  ProviderUnavailableError,
  type VerifiedProviderEvent,
} from './payment-provider.js';

/** The Stripe API version this adapter was written and tested against. */
export const STRIPE_API_VERSION = '2026-12-16.endive';
/** Tags our checkouts in the Stripe Dashboard, to tell this flow apart from any other. */
export const STRIPE_INTEGRATION_IDENTIFIER = 'fsm_invoice_payment_qwzkrnvt';
/** Signed events older or newer than this are refused (Stripe's own default). */
const SIGNATURE_TOLERANCE_SECONDS = 300;

export interface StripeProviderOptions {
  secretKey: string;
  /** The signing secret of the Connect webhook endpoint (events from connected accounts). */
  webhookSecret: string;
  /** Tests pass a fake transport; production uses the SDK's own. */
  httpClient?: NonNullable<ConstructorParameters<typeof Stripe>[1]>['httpClient'];
}

/**
 * D-4: Stripe, with each business paid into its own connected account (Connect, Accounts v2,
 * SaaS model: full Stripe Dashboard, Stripe collects its fees and owns losses, direct charges).
 *
 * Customers pay on Stripe-hosted Checkout. The integration never lists payment methods
 * (dynamic payment methods), so cards, Apple Pay, Google Pay, Link, bank debits and the other
 * methods each business turns on in its own Stripe Dashboard appear automatically wherever the
 * customer's device, country and currency support them. Card details never touch this app.
 */
export class StripePaymentProvider implements PaymentProviderAdapter {
  readonly name = 'stripe' as const;
  readonly accounts: ProviderAccounts;
  private readonly stripe: Stripe;

  constructor(private readonly options: StripeProviderOptions) {
    this.stripe = new Stripe(options.secretKey, {
      apiVersion: STRIPE_API_VERSION as Stripe.LatestApiVersion,
      maxNetworkRetries: 2,
      timeout: 20_000,
      appInfo: { name: 'FSM' },
      ...(options.httpClient ? { httpClient: options.httpClient } : {}),
    });
    this.accounts = {
      create: (business) => this.call(() => this.createAccount(business)),
      onboardingLink: (account, urls) => this.call(() => this.onboardingLink(account, urls)),
      status: (account) => this.call(() => this.accountStatus(account)),
    };
  }

  async createCheckout(request: CheckoutRequest) {
    const account = request.account;
    if (!account) throw new ProviderUnavailableError('No Stripe account is connected');
    const session = await this.call(() =>
      this.stripe.checkout.sessions.create(
        {
          mode: 'payment',
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: request.currency.toLowerCase(),
                unit_amount: Number(request.amountMinor),
                product_data: { name: request.description.slice(0, 250) },
              },
            },
          ],
          // Arriving back proves nothing (CUS-003): the webhook or a status query decides.
          success_url: request.returnUrl,
          cancel_url: request.returnUrl,
          client_reference_id: request.idempotencyKey,
          metadata: request.metadata,
          payment_intent_data: {
            description: request.description.slice(0, 1000),
            metadata: request.metadata,
          },
          integration_identifier: STRIPE_INTEGRATION_IDENTIFIER,
        },
        { stripeAccount: account, idempotencyKey: `checkout-${request.idempotencyKey}` },
      ),
    );
    if (!session.url) throw new ProviderUnavailableError('Stripe returned no checkout page');
    return { reference: session.id, checkoutUrl: session.url };
  }

  verifyEvent(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>,
  ): VerifiedProviderEvent | null {
    const header = headers['stripe-signature'];
    if (typeof header !== 'string' || header.length === 0) throw new ProviderSignatureError();
    let event: Stripe.Event;
    try {
      event = this.stripe.webhooks.constructEvent(
        rawBody,
        header,
        this.options.webhookSecret,
        SIGNATURE_TOLERANCE_SECONDS,
      );
    } catch (error) {
      if (error instanceof Stripe.errors.StripeSignatureVerificationError) {
        throw new ProviderSignatureError();
      }
      throw error;
    }
    const state = eventState(event);
    if (!state) return null;
    const session = event.data.object as Stripe.Checkout.Session;
    return {
      id: event.id,
      type: event.type,
      reference: session.id,
      account: event.account ?? null,
      ...state,
    };
  }

  async fetchStatus(reference: string, account: string | null): Promise<ProviderPaymentState> {
    if (!account) throw new ProviderUnavailableError('No Stripe account for this payment');
    let session: Stripe.Checkout.Session;
    try {
      session = await this.stripe.checkout.sessions.retrieve(
        reference,
        { expand: ['payment_intent'] },
        { stripeAccount: account },
      );
    } catch (error) {
      if (error instanceof Stripe.errors.StripeInvalidRequestError && error.statusCode === 404) {
        return { status: 'expired', failureReason: 'Stripe has no such checkout' };
      }
      throw new ProviderUnavailableError(describe(error));
    }
    return sessionState(session);
  }

  // ---- Connected accounts -------------------------------------------------------------------

  private async createAccount(business: { name: string; email: string; country: string }) {
    const account = await this.stripe.v2.core.accounts.create({
      display_name: business.name.slice(0, 100),
      contact_email: business.email,
      identity: { country: business.country.toLowerCase() },
      dashboard: 'full',
      defaults: { responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' } },
      configuration: { merchant: { capabilities: { card_payments: { requested: true } } } },
      include: ['configuration.merchant'],
    });
    return account.id;
  }

  private async onboardingLink(account: string, urls: { refreshUrl: string; returnUrl: string }) {
    const link = await this.stripe.v2.core.accountLinks.create({
      account,
      use_case: {
        type: 'account_onboarding',
        account_onboarding: {
          refresh_url: urls.refreshUrl,
          return_url: urls.returnUrl,
        },
      },
    });
    return link.url;
  }

  private async accountStatus(account: string): Promise<ProviderAccountState> {
    const found = await this.stripe.v2.core.accounts.retrieve(account, {
      include: ['configuration.merchant', 'requirements'],
    });
    return accountState(found);
  }

  /** Stripe errors become "provider unavailable"; the app changes nothing and says try again. */
  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof ProviderUnavailableError) throw error;
      throw new ProviderUnavailableError(describe(error));
    }
  }
}

function describe(error: unknown): string {
  if (error instanceof Stripe.errors.StripeError) {
    return `Stripe ${error.type}${error.code ? ` (${error.code})` : ''}: ${error.message}`;
  }
  return String(error);
}

/**
 * Checkout events (https://docs.stripe.com/checkout/fulfillment). `completed` with an unpaid
 * session is a bank debit still clearing: it stays pending until `async_payment_succeeded`.
 */
export function eventState(event: Stripe.Event): ProviderPaymentState | null {
  switch (event.type) {
    case 'checkout.session.completed':
      return event.data.object.payment_status === 'unpaid'
        ? { status: 'pending' }
        : { status: 'succeeded' };
    case 'checkout.session.async_payment_succeeded':
      return { status: 'succeeded' };
    case 'checkout.session.async_payment_failed':
      return { status: 'failed', failureReason: 'The bank payment did not go through' };
    case 'checkout.session.expired':
      return { status: 'expired' };
    default:
      return null;
  }
}

export function sessionState(session: Stripe.Checkout.Session): ProviderPaymentState {
  if (session.payment_status === 'paid' || session.payment_status === 'no_payment_required') {
    return { status: 'succeeded' };
  }
  if (session.status === 'expired') return { status: 'expired' };
  const intent =
    session.payment_intent && typeof session.payment_intent === 'object'
      ? session.payment_intent
      : null;
  if (session.status === 'complete' && intent) {
    if (intent.status === 'canceled' || intent.status === 'requires_payment_method') {
      return {
        status: 'failed' as OnlinePaymentStatus,
        failureReason: intent.last_payment_error?.message ?? 'The payment did not go through',
      };
    }
  }
  return { status: 'pending' };
}

export function accountState(account: Stripe.V2.Core.Account): ProviderAccountState {
  const card = account.configuration?.merchant?.capabilities?.card_payments;
  const waiting = (account.requirements?.entries ?? []).filter(
    (e) => e.awaiting_action_from === 'user',
  ).length;
  const needs =
    waiting > 0
      ? `Stripe needs ${waiting} more ${waiting === 1 ? 'detail' : 'details'} from you.`
      : '';
  switch (card?.status) {
    case 'active':
      return { status: 'ready', detail: '' };
    case 'restricted':
    case 'rejected':
    case 'unsupported':
      return {
        status: 'restricted',
        detail: needs || 'Stripe cannot take card payments for this account. Check Stripe.',
      };
    default:
      return {
        status: 'onboarding',
        detail: needs || 'Stripe is checking your details.',
      };
  }
}
