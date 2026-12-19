import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type {
  CompleteSandboxCheckoutInput,
  InvoicePaymentStatus,
  OnlinePayment,
  SandboxCheckout,
  StartedInvoicePayment,
} from '@fsm/contracts';
import {
  allocateOnlinePayment,
  balanceMinor,
  currencyMinorDigits,
  fromMinor,
  invoiceDisplayStatus,
  nextOnlinePaymentStatus,
  ONLINE_PAYMENT_REUSE_MINUTES,
  onlinePaymentAllocation,
  owedMinor,
  PAYMENT_PROVIDER_LABELS,
  type InvoiceLifecycle,
  type OnlinePaymentStatus,
} from '@fsm/domain';
import {
  and,
  desc,
  eq,
  gt,
  invoices,
  onlinePayments,
  organizations,
  organizationSettings,
  paymentProviderEvents,
  payments,
  recordAuditEvent,
  sql,
  withTenant,
  type DatabaseHandle,
  type Transaction,
} from '@fsm/database';
import { ApiError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { APP_CONFIG, type AppConfig } from '../../config.js';
import { DATABASE } from '../../database/database.module.js';
import { invoiceNotFound, orgToday } from '../invoices/invoices.service.js';
import {
  PAYMENT_PROVIDER,
  type PaymentProviderAdapter,
  type ProviderPaymentState,
  ProviderSignatureError,
  ProviderUnavailableError,
} from './payment-provider.js';
import { PaymentAccountsService } from './payment-accounts.service.js';
import { queuePaymentReceipt, queuePaymentReceivedAlert } from './payment-notices.js';
import { RefundsService } from './refunds.service.js';
import { SandboxPaymentProvider } from './sandbox-provider.js';

type OnlinePaymentRow = typeof onlinePayments.$inferSelect;
type Headers = Record<string, string | string[] | undefined>;

/** The customer's page asks the provider at most this often while a payment is waiting. */
const RECHECK_AFTER_MS = 5_000;

const linkNotFound = () =>
  new ApiError(
    404,
    'link_not_found',
    'This link is no longer valid. Ask the business for a new one.',
  );
const paymentNotFound = () =>
  new ApiError(404, 'online_payment_not_found', 'Online payment not found.');
const unavailable = () =>
  new ApiError(
    409,
    'online_payments_unavailable',
    'This business does not take online payments. Contact them to pay another way.',
  );
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * FIN-006 / CUS-003 (plan C-7): online invoice payments through whichever provider is configured.
 * The invoice balance only changes from a signature-verified provider event (each event applied
 * once) or from the provider's own answer when asked (reconciliation) — never because the
 * customer's browser came back from the provider.
 */
@Injectable()
export class OnlinePaymentsService {
  private readonly logger = new Logger(OnlinePaymentsService.name);

  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProviderAdapter | null,
    @Inject(PaymentAccountsService) private readonly accounts: PaymentAccountsService,
    @Inject(RefundsService) private readonly refunds: RefundsService,
  ) {}

  // ---- Office ----------------------------------------------------------------------------------

  list(tenant: TenantContext, invoiceId: string): Promise<{ items: OnlinePayment[] }> {
    return withTenant(this.database.db, tenant, async (tx) => {
      await this.invoiceFacts(tx, tenant.organizationId, invoiceId);
      const rows = await tx
        .select()
        .from(onlinePayments)
        .where(
          and(
            eq(onlinePayments.organizationId, tenant.organizationId),
            eq(onlinePayments.invoiceId, invoiceId),
          ),
        )
        .orderBy(desc(onlinePayments.createdAt), desc(onlinePayments.id));
      return { items: rows.map(present) };
    });
  }

  /** The office asks the provider now, e.g. when a webhook seems to be missing. */
  async check(tenant: TenantContext, invoiceId: string, paymentId: string): Promise<OnlinePayment> {
    const row = await withTenant(this.database.db, tenant, (tx) =>
      this.loadForInvoice(tx, tenant.organizationId, invoiceId, paymentId),
    );
    if (row.status !== 'pending') return present(row);
    const state = await this.askProvider(row);
    return withTenant(this.database.db, tenant, async (tx) => {
      const locked = await this.lock(tx, tenant.organizationId, paymentId);
      return present(await this.apply(tx, locked, state, 'reconciliation'));
    });
  }

  // ---- Customer (CUS-003) ----------------------------------------------------------------------

  async start(token: string): Promise<StartedInvoicePayment> {
    const link = await this.resolveLink(token);
    const provider = this.provider;
    if (!provider) throw unavailable();
    const scope = { organizationId: link.organizationId };
    // D-4: with Stripe, the money goes to the business's own connected account, which Stripe must
    // have cleared for card payments. Checked (and Stripe's answer stored) in its own transaction,
    // so a refusal still records what Stripe said, and no lock is held while Stripe answers.
    const payable = await withTenant(this.database.db, scope, async (tx) => {
      const [enabled] = await tx
        .select({ on: organizationSettings.onlinePayments })
        .from(organizationSettings)
        .where(eq(organizationSettings.organizationId, link.organizationId));
      return enabled?.on ? this.accounts.payableAccount(tx, link.organizationId) : null;
    });
    if (!payable) throw unavailable();
    return withTenant(this.database.db, scope, async (tx) => {
      const org = link.organizationId;
      // The lock serialises starts for one invoice, so a double click reuses one attempt.
      const [invoice] = await tx
        .select()
        .from(invoices)
        .where(and(eq(invoices.organizationId, org), eq(invoices.id, link.invoiceId)))
        .for('update');
      if (!invoice || invoice.lifecycle !== 'issued' || !invoice.document) throw linkNotFound();
      const [settings] = await tx
        .select({ enabled: organizationSettings.onlinePayments, name: organizations.displayName })
        .from(organizationSettings)
        .innerJoin(organizations, eq(organizations.id, organizationSettings.organizationId))
        .where(eq(organizationSettings.organizationId, org));
      if (!settings?.enabled) throw unavailable();
      const due = balanceMinor(
        owedMinor(invoice.totalMinor, invoice.creditedMinor),
        invoice.paidMinor,
      );
      if (due <= 0n) {
        throw new ApiError(409, 'nothing_due', 'This invoice has nothing left to pay.');
      }
      const [reusable] = await tx
        .select()
        .from(onlinePayments)
        .where(
          and(
            eq(onlinePayments.organizationId, org),
            eq(onlinePayments.invoiceId, invoice.id),
            eq(onlinePayments.status, 'pending'),
            eq(onlinePayments.amountMinor, due),
            gt(
              onlinePayments.createdAt,
              sql`now() - make_interval(mins => ${ONLINE_PAYMENT_REUSE_MINUTES})`,
            ),
          ),
        )
        .orderBy(desc(onlinePayments.createdAt))
        .limit(1);
      if (reusable) return { paymentId: reusable.id, checkoutUrl: reusable.checkoutUrl };

      const id = randomUUID();
      let checkout: { reference: string; checkoutUrl: string };
      try {
        checkout = await provider.createCheckout({
          amountMinor: due,
          currency: invoice.currency,
          description: `Invoice ${invoice.number} from ${settings.name}`,
          returnUrl: `${this.config.publicUrl.replace(/\/$/, '')}/portal/invoice?payment=${id}`,
          idempotencyKey: id,
          account: payable.account,
          metadata: {
            fsm_organization_id: org,
            fsm_invoice_id: invoice.id,
            fsm_online_payment_id: id,
            invoice_number: invoice.number,
          },
        });
      } catch (error) {
        this.logger.warn(`Payment provider refused a checkout: ${String(error)}`);
        throw providerDown();
      }
      await tx.insert(onlinePayments).values({
        id,
        organizationId: org,
        invoiceId: invoice.id,
        provider: provider.name,
        providerReference: checkout.reference,
        providerAccount: payable.account,
        amountMinor: due,
        currency: invoice.currency,
        checkoutUrl: checkout.checkoutUrl,
      });
      await recordAuditEvent(tx, {
        organizationId: org,
        actor: { type: 'customer' },
        action: 'invoice.online_payment_started',
        entityType: 'invoice',
        entityId: invoice.id,
        request: currentRequestContext(),
        metadata: {
          customerId: invoice.customerId,
          number: invoice.number,
          amount: fromMinor(due, currencyMinorDigits(invoice.currency)),
          provider: provider.name,
          onlinePaymentId: id,
        },
      });
      return { paymentId: id, checkoutUrl: checkout.checkoutUrl };
    });
  }

  /**
   * What the customer's page shows on return. A waiting payment is confirmed with the provider
   * first (at most every few seconds); the return itself is not evidence of anything.
   */
  async status(token: string, paymentId: string): Promise<InvoicePaymentStatus> {
    const link = await this.resolveLink(token);
    const scope = { organizationId: link.organizationId };
    let row = await withTenant(this.database.db, scope, (tx) =>
      this.loadForInvoice(tx, link.organizationId, link.invoiceId, paymentId, linkNotFound),
    );
    const stale = !row.checkedAt || Date.now() - row.checkedAt.getTime() > RECHECK_AFTER_MS;
    if (row.status === 'pending' && this.provider && stale) {
      try {
        const state = await this.askProvider(row);
        row = await withTenant(this.database.db, scope, async (tx) =>
          this.apply(
            tx,
            await this.lock(tx, link.organizationId, paymentId),
            state,
            'reconciliation',
          ),
        );
      } catch (error) {
        // The page keeps showing "waiting"; the webhook or a later check settles it.
        if (!(error instanceof ApiError)) throw error;
      }
    }
    return withTenant(this.database.db, scope, async (tx) => {
      const invoice = await this.invoiceFacts(tx, link.organizationId, link.invoiceId);
      const digits = currencyMinorDigits(row.currency);
      return {
        status: row.status,
        amount: fromMinor(row.amountMinor, digits),
        currency: row.currency,
        invoiceStatus: invoice.status,
        balance: fromMinor(invoice.balanceMinor, digits),
      };
    });
  }

  // ---- Provider webhook (FIN-006) --------------------------------------------------------------

  /**
   * A provider event: verified against the exact bytes received, then applied once. Events for
   * payments this app does not know are acknowledged and dropped, so the provider stops retrying.
   */
  async receive(providerName: string, rawBody: Buffer | undefined, headers: Headers) {
    const provider = this.provider;
    if (!provider || provider.name !== providerName) {
      throw new ApiError(404, 'unknown_provider', 'No such payment provider.');
    }
    let event;
    try {
      event = provider.verifyEvent(rawBody ?? Buffer.alloc(0), headers);
    } catch (error) {
      if (error instanceof ProviderSignatureError) {
        throw new ApiError(400, 'invalid_signature', 'The event signature did not verify.');
      }
      throw error;
    }
    if (!event) return { received: true as const };
    if (event.object === 'refund') {
      await this.refunds.receive(provider, event);
      return { received: true as const };
    }
    const lookup = await this.database.db.execute<{
      organization_id: string;
      online_payment_id: string;
    }>(sql`select * from online_payment_lookup(${provider.name}, ${event.reference})`);
    const match = lookup.rows[0];
    if (!match) {
      this.logger.warn(`Provider event ${event.id} names an unknown payment; acknowledged`);
      return { received: true as const };
    }
    await withTenant(this.database.db, { organizationId: match.organization_id }, async (tx) => {
      const row = await this.lock(tx, match.organization_id, match.online_payment_id);
      // A Stripe event must come from the business account the checkout was opened on.
      if (provider.accounts && event.account !== row.providerAccount) {
        this.logger.warn(`Provider event ${event.id} came from another account; ignored`);
        return;
      }
      const outcome = nextOnlinePaymentStatus(row.status, event.status).changed
        ? 'applied'
        : 'ignored';
      const [recorded] = await tx
        .insert(paymentProviderEvents)
        .values({
          organizationId: match.organization_id,
          provider: provider.name,
          providerEventId: event.id,
          eventType: event.type.slice(0, 100),
          onlinePaymentId: row.id,
          reportedStatus: event.status,
          outcome,
        })
        .onConflictDoNothing({
          target: [paymentProviderEvents.provider, paymentProviderEvents.providerEventId],
        })
        .returning({ id: paymentProviderEvents.id });
      // A redelivered event changes nothing (PRD 17.2: delivered twice, balance updated once).
      if (!recorded) return;
      await this.apply(tx, row, event, 'event');
    });
    return { received: true as const };
  }

  // ---- Sandbox provider pages (development and tests) ------------------------------------------

  private sandbox(): SandboxPaymentProvider {
    if (!(this.provider instanceof SandboxPaymentProvider)) {
      throw new ApiError(
        404,
        'sandbox_not_enabled',
        'The sandbox payment provider is not enabled.',
      );
    }
    return this.provider;
  }

  sandboxView(reference: string): SandboxCheckout {
    const session = this.sandbox().session(reference);
    if (!session) throw new ApiError(404, 'checkout_not_found', 'This checkout does not exist.');
    return {
      reference: session.reference,
      amount: fromMinor(session.amountMinor, currencyMinorDigits(session.currency)),
      currency: session.currency,
      description: session.description,
      status: session.status,
    };
  }

  async sandboxComplete(input: CompleteSandboxCheckoutInput): Promise<{ returnUrl: string }> {
    const sandbox = this.sandbox();
    const session = sandbox.session(input.reference);
    if (!session) throw new ApiError(404, 'checkout_not_found', 'This checkout does not exist.');
    if (session.status === 'succeeded') {
      throw new ApiError(409, 'already_paid', 'This checkout has already been paid.');
    }
    sandbox.complete(input.reference, input.outcome);
    if (input.notify) {
      const { body, headers } = sandbox.signedEvent(input.reference);
      await this.receive('sandbox', Buffer.from(body), headers);
    }
    return { returnUrl: session.returnUrl };
  }

  // ---- Internals -------------------------------------------------------------------------------

  private async askProvider(row: OnlinePaymentRow): Promise<ProviderPaymentState> {
    const provider = this.provider;
    if (!provider || provider.name !== row.provider) throw providerDown();
    try {
      return await provider.fetchStatus(row.providerReference, row.providerAccount);
    } catch (error) {
      if (!(error instanceof ProviderUnavailableError)) {
        this.logger.warn(`Payment provider status query failed: ${String(error)}`);
      }
      throw providerDown();
    }
  }

  /**
   * Moves an attempt to what the provider reported. On success, what the invoice still owes is
   * recorded as a payment (the invoice trigger raises the paid amount); anything beyond that
   * stays unallocated on the attempt. Every change is audited.
   */
  private async apply(
    tx: Transaction,
    row: OnlinePaymentRow,
    state: ProviderPaymentState,
    source: 'event' | 'reconciliation',
  ): Promise<OnlinePaymentRow> {
    const org = row.organizationId;
    const next = nextOnlinePaymentStatus(row.status, state.status);
    if (!next.changed) {
      if (source === 'reconciliation') {
        const [checked] = await tx
          .update(onlinePayments)
          .set({ checkedAt: sql`now()` })
          .where(and(eq(onlinePayments.organizationId, org), eq(onlinePayments.id, row.id)))
          .returning();
        return checked!;
      }
      return row;
    }
    const [invoice] = await tx
      .select()
      .from(invoices)
      .where(and(eq(invoices.organizationId, org), eq(invoices.id, row.invoiceId)))
      .for('update');
    const digits = currencyMinorDigits(row.currency);
    const base = {
      customerId: invoice!.customerId,
      number: invoice!.number,
      onlinePaymentId: row.id,
      provider: row.provider,
      source,
    };
    let allocatedMinor = 0n;
    if (next.status === 'succeeded') {
      const allocation = allocateOnlinePayment({
        amountMinor: row.amountMinor,
        invoiceIssued: invoice!.lifecycle === 'issued',
        openBalanceMinor: balanceMinor(
          owedMinor(invoice!.totalMinor, invoice!.creditedMinor),
          invoice!.paidMinor,
        ),
      });
      allocatedMinor = allocation.allocatedMinor;
      if (allocatedMinor > 0n) {
        const [{ today }] = (
          await tx.execute<{ today: string }>(sql`select ${orgToday(org)}::text as today`)
        ).rows as [{ today: string }];
        await tx.insert(payments).values({
          organizationId: org,
          invoiceId: row.invoiceId,
          amountMinor: allocatedMinor,
          currency: row.currency,
          method: 'card',
          receivedOn: today,
          reference: row.providerReference,
          notes: `Paid online (${PAYMENT_PROVIDER_LABELS[row.provider]})`,
          idempotencyKey: randomUUID(),
          recordedByUserId: null,
          onlinePaymentId: row.id,
        });
        const paid = invoice!.paidMinor + allocatedMinor;
        await recordAuditEvent(tx, {
          organizationId: org,
          actor: { type: 'system' },
          action: 'payment.recorded',
          entityType: 'invoice',
          entityId: row.invoiceId,
          metadata: {
            ...base,
            amount: fromMinor(allocatedMinor, digits),
            method: 'online',
            receivedOn: today,
            balance: fromMinor(
              balanceMinor(owedMinor(invoice!.totalMinor, invoice!.creditedMinor), paid),
              digits,
            ),
          },
        });
        // FIN-006: a receipt to the customer, and NOT-001: a note to the office.
        const notice = {
          organizationId: org,
          invoice: {
            id: row.invoiceId,
            number: invoice!.number,
            title: invoice!.title,
            customerId: invoice!.customerId,
            currency: row.currency,
            totalMinor: invoice!.totalMinor,
            creditedMinor: invoice!.creditedMinor,
            paidMinor: invoice!.paidMinor,
          },
          amountMinor: allocatedMinor,
          method: 'online' as const,
          receivedOn: today,
        };
        await queuePaymentReceipt(tx, notice);
        await queuePaymentReceivedAlert(tx, notice, this.config.publicUrl);
      }
      if (allocation.unallocatedMinor > 0n) {
        await recordAuditEvent(tx, {
          organizationId: org,
          actor: { type: 'system' },
          action: 'invoice.online_payment_unallocated',
          entityType: 'invoice',
          entityId: row.invoiceId,
          metadata: {
            ...base,
            amount: fromMinor(row.amountMinor, digits),
            unallocated: fromMinor(allocation.unallocatedMinor, digits),
          },
        });
      }
    } else {
      await recordAuditEvent(tx, {
        organizationId: org,
        actor: { type: 'system' },
        action: `invoice.online_payment_${next.status}`,
        entityType: 'invoice',
        entityId: row.invoiceId,
        metadata: { ...base, amount: fromMinor(row.amountMinor, digits) },
      });
    }
    const [updated] = await tx
      .update(onlinePayments)
      .set({
        status: next.status,
        allocatedMinor,
        failureReason: next.status === 'succeeded' ? '' : (state.failureReason ?? '').slice(0, 500),
        completedAt: sql`now()`,
        ...(source === 'reconciliation' ? { checkedAt: sql`now()` } : {}),
        version: sql`${onlinePayments.version} + 1`,
      })
      .where(and(eq(onlinePayments.organizationId, org), eq(onlinePayments.id, row.id)))
      .returning();
    return updated!;
  }

  private async lock(tx: Transaction, organizationId: string, id: string) {
    const [row] = await tx
      .select()
      .from(onlinePayments)
      .where(and(eq(onlinePayments.organizationId, organizationId), eq(onlinePayments.id, id)))
      .for('update');
    if (!row) throw paymentNotFound();
    return row;
  }

  private async loadForInvoice(
    tx: Transaction,
    organizationId: string,
    invoiceId: string,
    id: string,
    notFound = paymentNotFound,
  ) {
    const [row] = await tx
      .select()
      .from(onlinePayments)
      .where(
        and(
          eq(onlinePayments.organizationId, organizationId),
          eq(onlinePayments.invoiceId, invoiceId),
          eq(onlinePayments.id, id),
        ),
      );
    if (!row) throw notFound();
    return row;
  }

  private async invoiceFacts(tx: Transaction, organizationId: string, invoiceId: string) {
    const [row] = await tx
      .select({ invoice: invoices, today: sql<string>`${orgToday(organizationId)}::text` })
      .from(invoices)
      .where(and(eq(invoices.organizationId, organizationId), eq(invoices.id, invoiceId)));
    if (!row) throw invoiceNotFound();
    const i = row.invoice;
    const owed = owedMinor(i.totalMinor, i.creditedMinor);
    return {
      status: invoiceDisplayStatus({
        lifecycle: i.lifecycle as InvoiceLifecycle,
        totalMinor: i.totalMinor,
        paidMinor: i.paidMinor,
        creditedMinor: i.creditedMinor,
        dueDate: i.dueDate,
        today: row.today,
      }),
      balanceMinor: balanceMinor(owed, i.paidMinor),
    };
  }

  private async resolveLink(token: string) {
    const result = await this.database.db.execute<{
      organization_id: string;
      invoice_id: string;
    }>(sql`select * from invoice_link_lookup(${hashToken(token)})`);
    const row = result.rows[0];
    if (!row) throw linkNotFound();
    return { organizationId: row.organization_id, invoiceId: row.invoice_id };
  }
}

const providerDown = () =>
  new ApiError(
    503,
    'payment_provider_unavailable',
    'The payment provider is not responding. Try again in a few minutes.',
  );

function present(row: OnlinePaymentRow): OnlinePayment {
  const digits = currencyMinorDigits(row.currency);
  const succeeded = row.status === 'succeeded';
  return {
    id: row.id,
    provider: row.provider,
    providerReference: row.providerReference,
    amount: fromMinor(row.amountMinor, digits),
    currency: row.currency,
    status: row.status as OnlinePaymentStatus,
    allocated: fromMinor(row.allocatedMinor, digits),
    unallocated: fromMinor(succeeded ? row.amountMinor - row.allocatedMinor : 0n, digits),
    allocation: succeeded ? onlinePaymentAllocation(row.amountMinor, row.allocatedMinor) : null,
    failureReason: row.failureReason,
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
    checkedAt: row.checkedAt?.toISOString() ?? null,
  };
}
