import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { DecideRefundInput, RecordRefundInput, RefundPreview } from '@fsm/contracts';
import {
  checkRefund,
  currencyMinorDigits,
  fromMinor,
  nextRefundRequestStatus,
  normalizeDecimal,
  PAYMENT_PROVIDER_LABELS,
  refundDecisionAllowed,
  refundNeedsApproval,
  toMinor,
  type PaymentProviderName,
  type ProviderRefundStatus,
} from '@fsm/domain';
import {
  activeStaff,
  and,
  eq,
  inArray,
  invoices,
  onlinePayments,
  organizations,
  organizationSettings,
  paymentProviderEvents,
  paymentRefunds,
  payments,
  queueNotification,
  recordAuditEvent,
  refundRequests,
  sql,
  staffWithPermission,
  withTenant,
  type AuditActor,
  type DatabaseHandle,
  type Transaction,
} from '@fsm/database';
import { ApiError, RequestValidationError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { APP_CONFIG, type AppConfig } from '../../config.js';
import { DATABASE } from '../../database/database.module.js';
import {
  PAYMENT_PROVIDER,
  type PaymentProviderAdapter,
  type ProviderRefundState,
  ProviderRefusedError,
  ProviderUnavailableError,
  type VerifiedRefundEvent,
} from './payment-provider.js';

type RequestRow = typeof refundRequests.$inferSelect;
type InvoiceRow = typeof invoices.$inferSelect;
type PaymentRow = typeof payments.$inferSelect;

const OPEN = ['awaiting_approval', 'processing'] as const;

// Defined here rather than imported: the invoices service depends on this one.
const invoiceNotFound = () => new ApiError(404, 'invoice_not_found', 'Invoice not found.');
const orgToday = (organizationId: string) =>
  sql<string>`(now() at time zone (select timezone from organizations where id = ${organizationId}))::date`;
const invalid = (path: string, code: string, message: string) =>
  new RequestValidationError([{ path, code, message }]);
const paymentNotFound = () => new ApiError(404, 'payment_not_found', 'Payment not found.');
const requestNotFound = () =>
  new ApiError(404, 'refund_request_not_found', 'Refund request not found.');
const providerDown = (provider: PaymentProviderName | null, saved = false) =>
  new ApiError(
    503,
    'payment_provider_unavailable',
    `${provider ? PAYMENT_PROVIDER_LABELS[provider] : 'The payment provider'} is not responding.${
      saved
        ? ' The refund is saved as pending; check on it again in a few minutes.'
        : ' Nothing was refunded. Try again in a few minutes.'
    }`,
  );

/**
 * FIN-007 with D-4: refunds that follow common payment-industry practice.
 *
 * - A payment taken online is refunded through the provider to the card, wallet or bank account
 *   it came from; it cannot be "refunded in cash" or reversed here. The provider keeps its fee.
 * - Such a refund counts only once the provider confirms it. Until then it shows as pending and
 *   holds its amount, so the same money cannot be refunded twice; if it fails, nothing changes
 *   on the invoice and the person who asked is told. A refund that fails after it succeeded puts
 *   the money back on the invoice as a payment.
 * - When the business sets an approval amount (off by default), refunds at or above it wait for
 *   a second person; nobody approves their own refund.
 */
@Injectable()
export class RefundsService {
  private readonly logger = new Logger(RefundsService.name);

  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProviderAdapter | null,
  ) {}

  // ---- Reading -----------------------------------------------------------------------------------

  async preview(
    tenant: TenantContext,
    invoiceId: string,
    paymentId: string,
  ): Promise<RefundPreview> {
    const facts = await withTenant(this.database.db, tenant, async (tx) => {
      const invoice = await this.invoice(tx, tenant.organizationId, invoiceId, false);
      const payment = await this.payment(tx, tenant.organizationId, invoiceId, paymentId);
      const online = await this.onlineOf(tx, payment);
      const held = await this.held(tx, tenant.organizationId, paymentId);
      const threshold = await this.threshold(tx, tenant.organizationId);
      return { invoice, payment, online, held, threshold };
    });
    const digits = currencyMinorDigits(facts.invoice.currency);
    const base = {
      refundable: fromMinor(facts.payment.amountMinor - facts.held, digits),
      approvalThreshold: facts.threshold,
    };
    if (!facts.online) {
      return { ...base, channel: 'manual', provider: null, destination: null, disputed: false };
    }
    const provider = this.providerFor(facts.online.provider);
    try {
      const details = await provider.paymentDetails(
        facts.online.providerReference,
        facts.online.providerAccount,
      );
      return { ...base, channel: 'provider', provider: provider.name, ...details };
    } catch (error) {
      this.logger.warn(`Refund preview could not reach the provider: ${String(error)}`);
      throw providerDown(provider.name);
    }
  }

  // ---- Asking for a refund -----------------------------------------------------------------------

  /**
   * Records a refund now (a manual refund under the approval amount), or opens a request: one
   * waiting for approval, or one sent to the provider straight away.
   */
  async record(
    tenant: TenantContext,
    invoiceId: string,
    paymentId: string,
    input: RecordRefundInput,
  ): Promise<void> {
    const sendNow = await withTenant(this.database.db, tenant, async (tx) => {
      const org = tenant.organizationId;
      const invoice = await this.invoice(tx, org, invoiceId, true);
      if (await this.replayed(tx, org, paymentId, input.idempotencyKey)) return null;
      const payment = await this.payment(tx, org, invoiceId, paymentId);
      if (invoice.lifecycle !== 'issued') {
        throw new ApiError(409, 'invoice_not_issued', 'Refunds need an issued invoice.');
      }
      const digits = currencyMinorDigits(invoice.currency);
      const amountMinor = amountToMinor(input.amount, digits);
      const online = await this.onlineOf(tx, payment);
      if (online && input.kind === 'reversal') {
        throw new ApiError(
          409,
          'online_payment_reversal',
          `This payment was made online through ${PAYMENT_PROVIDER_LABELS[online.provider]}, so it cannot be reversed here. Refund it instead: the money goes back to where it came from.`,
        );
      }
      const today = await this.today(tx, org);
      if (!online) {
        if (input.refundedOn > today) {
          throw invalid('body.refundedOn', 'date_in_future', 'The date cannot be in the future');
        }
        if (input.refundedOn < payment.receivedOn) {
          throw invalid(
            'body.refundedOn',
            'before_payment',
            'The date cannot be before the payment was received',
          );
        }
      } else {
        // The provider decides where and when the money goes; check it can be asked first.
        this.providerFor(online.provider);
      }
      await this.checkAmount(tx, org, payment, amountMinor, input.kind, digits);
      const threshold = await this.threshold(tx, org);
      const needsApproval = refundNeedsApproval(fromMinor(amountMinor, digits), threshold);

      if (!online && !needsApproval) {
        // A refund made outside the app, recorded as it happened (the original FIN-007 path).
        await this.insertRefund(tx, tenant.userId, {
          organizationId: org,
          paymentId,
          invoiceId,
          kind: input.kind,
          amountMinor,
          currency: invoice.currency,
          method: input.kind === 'refund' ? input.method : null,
          refundedOn: input.refundedOn,
          reason: input.reason,
          reference: input.reference,
          idempotencyKey: input.idempotencyKey,
        });
        await this.audit(
          tx,
          user(tenant),
          input.kind === 'refund' ? 'payment.refunded' : 'payment.reversed',
          invoice,
          {
            paymentId,
            amount: fromMinor(amountMinor, digits),
            ...(input.kind === 'refund' ? { method: input.method } : {}),
            refundedOn: input.refundedOn,
            reason: input.reason,
          },
        );
        return null;
      }

      const [request] = await tx
        .insert(refundRequests)
        .values({
          organizationId: org,
          invoiceId,
          paymentId,
          kind: input.kind,
          amountMinor,
          currency: invoice.currency,
          // Online, the money goes back the way it came, whatever was picked.
          method: input.kind === 'refund' ? (online ? payment.method : input.method) : null,
          refundedOn: online ? today : input.refundedOn,
          reason: input.reason,
          reference: input.reference,
          idempotencyKey: input.idempotencyKey,
          channel: online ? 'provider' : 'manual',
          status: needsApproval ? 'awaiting_approval' : 'processing',
          provider: online?.provider ?? null,
          providerAccount: online?.providerAccount ?? null,
          requestedByUserId: tenant.userId,
        })
        .returning();
      await this.audit(tx, user(tenant), 'payment.refund_requested', invoice, {
        paymentId,
        refundRequestId: request!.id,
        kind: input.kind,
        amount: fromMinor(amountMinor, digits),
        channel: request!.channel,
        ...(online ? { provider: online.provider } : {}),
        needsApproval,
        reason: input.reason,
      });
      if (needsApproval) {
        await this.notifyApprovers(tx, invoice, request!, tenant.userId);
        return null;
      }
      return request!.id;
    });
    if (sendNow) await this.send(tenant.organizationId, invoiceId, sendNow);
  }

  // ---- Approval ----------------------------------------------------------------------------------

  async approve(
    tenant: TenantContext,
    invoiceId: string,
    requestId: string,
    input: DecideRefundInput,
  ): Promise<void> {
    const sendNow = await withTenant(this.database.db, tenant, async (tx) => {
      const org = tenant.organizationId;
      const invoice = await this.invoice(tx, org, invoiceId, true);
      const request = await this.lockRequest(tx, org, invoiceId, requestId);
      this.decisionAllowed(tenant, request, 'approve');
      if (invoice.lifecycle !== 'issued') {
        throw new ApiError(409, 'invoice_not_issued', 'Refunds need an issued invoice.');
      }
      const payment = await this.payment(tx, org, invoiceId, request.paymentId);
      const digits = currencyMinorDigits(invoice.currency);
      // Still fits: other refunds may have been made since it was asked for.
      await this.checkAmount(
        tx,
        org,
        payment,
        request.amountMinor,
        request.kind,
        digits,
        request.id,
      );
      const decided = {
        decidedByUserId: tenant.userId,
        decidedAt: sql`now()`,
        decisionNote: input.note,
        version: sql`${refundRequests.version} + 1`,
      };
      await this.audit(tx, user(tenant), 'payment.refund_approved', invoice, {
        paymentId: request.paymentId,
        refundRequestId: request.id,
        amount: fromMinor(request.amountMinor, digits),
        ...(input.note ? { note: input.note } : {}),
      });
      if (request.channel === 'provider') {
        this.providerFor(request.provider!);
        await tx
          .update(refundRequests)
          .set({ ...decided, status: 'processing' })
          .where(and(eq(refundRequests.organizationId, org), eq(refundRequests.id, request.id)));
        return request.id;
      }
      const refundId = await this.insertRefund(tx, request.requestedByUserId, {
        organizationId: org,
        paymentId: request.paymentId,
        invoiceId,
        kind: request.kind,
        amountMinor: request.amountMinor,
        currency: request.currency,
        method: request.method,
        refundedOn: request.refundedOn,
        reason: request.reason,
        reference: request.reference,
        idempotencyKey: randomUUID(),
      });
      await tx
        .update(refundRequests)
        .set({
          ...decided,
          status: 'succeeded',
          paymentRefundId: refundId,
          completedAt: sql`now()`,
        })
        .where(and(eq(refundRequests.organizationId, org), eq(refundRequests.id, request.id)));
      await this.audit(
        tx,
        user(tenant),
        request.kind === 'refund' ? 'payment.refunded' : 'payment.reversed',
        invoice,
        {
          paymentId: request.paymentId,
          refundRequestId: request.id,
          amount: fromMinor(request.amountMinor, digits),
          ...(request.method ? { method: request.method } : {}),
          refundedOn: request.refundedOn,
          reason: request.reason,
        },
      );
      return null;
    });
    if (sendNow) await this.send(tenant.organizationId, invoiceId, sendNow);
  }

  /** Turns down a request waiting for approval; the requester may withdraw their own. */
  async reject(
    tenant: TenantContext,
    invoiceId: string,
    requestId: string,
    input: DecideRefundInput,
  ): Promise<void> {
    await withTenant(this.database.db, tenant, async (tx) => {
      const org = tenant.organizationId;
      const invoice = await this.invoice(tx, org, invoiceId, true);
      const request = await this.lockRequest(tx, org, invoiceId, requestId);
      this.decisionAllowed(tenant, request, 'reject');
      await tx
        .update(refundRequests)
        .set({
          status: 'rejected',
          decidedByUserId: tenant.userId,
          decidedAt: sql`now()`,
          decisionNote: input.note,
          completedAt: sql`now()`,
          version: sql`${refundRequests.version} + 1`,
        })
        .where(and(eq(refundRequests.organizationId, org), eq(refundRequests.id, request.id)));
      const own = request.requestedByUserId === tenant.userId;
      await this.audit(
        tx,
        user(tenant),
        own ? 'payment.refund_withdrawn' : 'payment.refund_rejected',
        invoice,
        {
          paymentId: request.paymentId,
          refundRequestId: request.id,
          amount: fromMinor(request.amountMinor, currencyMinorDigits(request.currency)),
          ...(input.note ? { note: input.note } : {}),
        },
      );
      if (!own) {
        await this.notifyRequester(tx, invoice, request, 'rejected', input.note);
      }
    });
  }

  // ---- The provider ------------------------------------------------------------------------------

  /** Asks the provider where a pending refund stands (or asks again if it never answered). */
  async check(tenant: TenantContext, invoiceId: string, requestId: string): Promise<void> {
    const request = await withTenant(this.database.db, tenant, async (tx) => {
      await this.invoice(tx, tenant.organizationId, invoiceId, false);
      const [row] = await tx
        .select()
        .from(refundRequests)
        .where(
          and(
            eq(refundRequests.organizationId, tenant.organizationId),
            eq(refundRequests.invoiceId, invoiceId),
            eq(refundRequests.id, requestId),
          ),
        );
      if (!row) throw requestNotFound();
      if (row.channel !== 'provider' || row.status !== 'processing') {
        throw new ApiError(
          409,
          'refund_not_pending',
          'This refund is not waiting on the provider.',
        );
      }
      return row;
    });
    if (!request.providerRefundId) {
      await this.send(tenant.organizationId, invoiceId, request.id);
      return;
    }
    const provider = this.providerFor(request.provider!);
    let state: ProviderRefundState;
    try {
      state = await provider.fetchRefund(request.providerRefundId, request.providerAccount);
    } catch (error) {
      this.logger.warn(`Refund status query failed: ${String(error)}`);
      throw providerDown(provider.name, true);
    }
    await withTenant(this.database.db, { organizationId: tenant.organizationId }, (tx) =>
      this.applyLocked(tx, tenant.organizationId, request.id, state, 'reconciliation'),
    );
  }

  /** A verified provider event about a refund (called by the webhook endpoint). */
  async receive(provider: PaymentProviderAdapter, event: VerifiedRefundEvent): Promise<void> {
    const lookup = await this.database.db.execute<{
      organization_id: string;
      refund_request_id: string;
    }>(
      sql`select * from refund_request_lookup(${provider.name}, ${event.refund.id}, ${event.requestId ?? ''})`,
    );
    const match = lookup.rows[0];
    if (!match) {
      this.logger.warn(`Provider event ${event.id} names an unknown refund; acknowledged`);
      return;
    }
    const org = match.organization_id;
    await withTenant(this.database.db, { organizationId: org }, async (tx) => {
      const [row] = await tx
        .select({ request: refundRequests, onlinePaymentId: payments.onlinePaymentId })
        .from(refundRequests)
        .innerJoin(
          payments,
          and(
            eq(payments.organizationId, refundRequests.organizationId),
            eq(payments.id, refundRequests.paymentId),
          ),
        )
        .where(
          and(
            eq(refundRequests.organizationId, org),
            eq(refundRequests.id, match.refund_request_id),
          ),
        );
      if (!row?.onlinePaymentId) return;
      if (provider.accounts && event.account !== row.request.providerAccount) {
        this.logger.warn(`Provider event ${event.id} came from another account; ignored`);
        return;
      }
      const outcome = nextRefundRequestStatus(row.request.status, event.refund.status).changed
        ? 'applied'
        : 'ignored';
      const [recorded] = await tx
        .insert(paymentProviderEvents)
        .values({
          organizationId: org,
          provider: provider.name,
          providerEventId: event.id,
          eventType: event.type.slice(0, 100),
          onlinePaymentId: row.onlinePaymentId,
          reportedStatus: event.refund.status,
          outcome,
        })
        .onConflictDoNothing({
          target: [paymentProviderEvents.provider, paymentProviderEvents.providerEventId],
        })
        .returning({ id: paymentProviderEvents.id });
      // A redelivered event changes nothing.
      if (!recorded) return;
      await this.applyLocked(tx, org, row.request.id, event.refund, 'event');
    });
  }

  /** Sends a processing request to the provider, then applies its answer. */
  private async send(organizationId: string, invoiceId: string, requestId: string): Promise<void> {
    const db = this.database.db;
    const tenant = { organizationId };
    const { request, online, invoice } = await withTenant(db, tenant, async (tx) => {
      const [row] = await tx
        .select({ request: refundRequests, onlinePaymentId: payments.onlinePaymentId })
        .from(refundRequests)
        .innerJoin(
          payments,
          and(
            eq(payments.organizationId, refundRequests.organizationId),
            eq(payments.id, refundRequests.paymentId),
          ),
        )
        .where(
          and(eq(refundRequests.organizationId, organizationId), eq(refundRequests.id, requestId)),
        );
      const [op] = await tx
        .select()
        .from(onlinePayments)
        .where(
          and(
            eq(onlinePayments.organizationId, organizationId),
            eq(onlinePayments.id, row!.onlinePaymentId!),
          ),
        );
      const [inv] = await tx
        .select()
        .from(invoices)
        .where(and(eq(invoices.organizationId, organizationId), eq(invoices.id, invoiceId)));
      return { request: row!.request, online: op!, invoice: inv! };
    });
    const provider = this.providerFor(request.provider!);
    let state: ProviderRefundState;
    try {
      state = await provider.refund({
        reference: online.providerReference,
        account: request.providerAccount,
        amountMinor: request.amountMinor,
        currency: request.currency,
        // The request's own id: asking again (Check with provider) can never refund twice.
        idempotencyKey: request.id,
        metadata: {
          fsm_organization_id: organizationId,
          fsm_invoice_id: invoiceId,
          fsm_refund_request_id: request.id,
          invoice_number: invoice.number,
        },
      });
    } catch (error) {
      if (error instanceof ProviderRefusedError) {
        await withTenant(db, tenant, async (tx) => {
          const [locked] = await tx
            .select()
            .from(refundRequests)
            .where(
              and(
                eq(refundRequests.organizationId, organizationId),
                eq(refundRequests.id, requestId),
              ),
            )
            .for('update');
          if (locked?.status !== 'processing') return;
          await this.fail(tx, invoice, locked, error.message, 'provider');
        });
        throw new ApiError(409, 'refund_declined', error.message);
      }
      if (!(error instanceof ProviderUnavailableError)) {
        this.logger.warn(`Refund request failed: ${String(error)}`);
      }
      // Stripe may still have made it: the request stays pending and holds its amount.
      throw providerDown(provider.name, true);
    }
    await withTenant(db, tenant, (tx) =>
      this.applyLocked(tx, organizationId, requestId, state, 'request'),
    );
  }

  /** Moves a request to what the provider reported, once, with the invoice locked. */
  private async applyLocked(
    tx: Transaction,
    org: string,
    requestId: string,
    state: ProviderRefundState,
    source: 'request' | 'event' | 'reconciliation',
  ) {
    const [head] = await tx
      .select({ invoiceId: refundRequests.invoiceId })
      .from(refundRequests)
      .where(and(eq(refundRequests.organizationId, org), eq(refundRequests.id, requestId)));
    if (!head) return;
    const invoice = await this.invoice(tx, org, head.invoiceId, true);
    const [request] = await tx
      .select()
      .from(refundRequests)
      .where(and(eq(refundRequests.organizationId, org), eq(refundRequests.id, requestId)))
      .for('update');
    if (!request) return;
    if (!request.providerRefundId) {
      await tx
        .update(refundRequests)
        .set({ providerRefundId: state.id })
        .where(and(eq(refundRequests.organizationId, org), eq(refundRequests.id, request.id)));
    }
    const next = nextRefundRequestStatus(request.status, state.status as ProviderRefundStatus);
    if (!next.changed) return;
    const digits = currencyMinorDigits(request.currency);
    const system: AuditActor = { type: 'system' };
    if (next.effect === 'record') {
      const today = await this.today(tx, org);
      const refundId = await this.insertRefund(tx, request.requestedByUserId, {
        organizationId: org,
        paymentId: request.paymentId,
        invoiceId: request.invoiceId,
        kind: 'refund',
        amountMinor: request.amountMinor,
        currency: request.currency,
        method: request.method,
        refundedOn: today,
        reason: request.reason,
        reference: state.id.slice(0, 200),
        idempotencyKey: randomUUID(),
      });
      await tx
        .update(refundRequests)
        .set({
          status: 'succeeded',
          paymentRefundId: refundId,
          refundedOn: today,
          completedAt: sql`now()`,
          version: sql`${refundRequests.version} + 1`,
        })
        .where(and(eq(refundRequests.organizationId, org), eq(refundRequests.id, request.id)));
      await this.audit(tx, system, 'payment.refunded', invoice, {
        paymentId: request.paymentId,
        refundRequestId: request.id,
        amount: fromMinor(request.amountMinor, digits),
        method: request.method,
        refundedOn: today,
        reason: request.reason,
        provider: request.provider,
        source,
      });
      return;
    }
    const reason = state.failureReason || 'The refund did not go through.';
    if (next.effect === 'return') {
      await this.returned(tx, invoice, request, reason);
      return;
    }
    await this.fail(tx, invoice, request, reason, source);
  }

  private async fail(
    tx: Transaction,
    invoice: InvoiceRow,
    request: RequestRow,
    reason: string,
    source: string,
  ) {
    await tx
      .update(refundRequests)
      .set({
        status: 'failed',
        failureReason: reason.slice(0, 500),
        completedAt: sql`now()`,
        version: sql`${refundRequests.version} + 1`,
      })
      .where(
        and(
          eq(refundRequests.organizationId, request.organizationId),
          eq(refundRequests.id, request.id),
        ),
      );
    await this.audit(tx, { type: 'system' }, 'payment.refund_failed', invoice, {
      paymentId: request.paymentId,
      refundRequestId: request.id,
      amount: fromMinor(request.amountMinor, currencyMinorDigits(request.currency)),
      provider: request.provider,
      failureReason: reason.slice(0, 500),
      source,
    });
    await this.notifyRequester(tx, invoice, request, 'failed', reason);
  }

  /**
   * The provider confirmed the refund and later reported it failed (e.g. a closed card): the
   * money stayed with the business, so it goes back on the invoice as a payment.
   */
  private async returned(
    tx: Transaction,
    invoice: InvoiceRow,
    request: RequestRow,
    reason: string,
  ) {
    const org = request.organizationId;
    const digits = currencyMinorDigits(request.currency);
    let returnPaymentId: string | null = null;
    try {
      returnPaymentId = await tx.transaction(async (sp) => {
        const today = await this.today(sp, org);
        const [row] = await sp
          .insert(payments)
          .values({
            organizationId: org,
            invoiceId: request.invoiceId,
            amountMinor: request.amountMinor,
            currency: request.currency,
            method: request.method ?? 'other',
            receivedOn: today,
            reference: (request.providerRefundId ?? '').slice(0, 200),
            notes:
              `Refund returned: ${PAYMENT_PROVIDER_LABELS[request.provider!]} could not complete the refund, so the money stayed with you. ${reason}`.slice(
                0,
                2000,
              ),
            idempotencyKey: randomUUID(),
            recordedByUserId: null,
          })
          .returning({ id: payments.id });
        return row!.id;
      });
    } catch (error) {
      // The invoice changed since (voided, credited): the office records it by hand.
      this.logger.warn(`Could not put a returned refund back on the invoice: ${String(error)}`);
    }
    await tx
      .update(refundRequests)
      .set({
        status: 'failed',
        failureReason: reason.slice(0, 500),
        returnPaymentId,
        version: sql`${refundRequests.version} + 1`,
      })
      .where(and(eq(refundRequests.organizationId, org), eq(refundRequests.id, request.id)));
    await this.audit(tx, { type: 'system' }, 'payment.refund_returned', invoice, {
      paymentId: request.paymentId,
      refundRequestId: request.id,
      amount: fromMinor(request.amountMinor, digits),
      provider: request.provider,
      failureReason: reason.slice(0, 500),
      returnedToInvoice: returnPaymentId !== null,
    });
    await this.notifyRequester(tx, invoice, request, 'failed', reason);
  }

  // ---- Helpers -----------------------------------------------------------------------------------

  private providerFor(name: PaymentProviderName): PaymentProviderAdapter {
    if (!this.provider || this.provider.name !== name) throw providerDown(name);
    return this.provider;
  }

  private async invoice(tx: Transaction, org: string, id: string, lock: boolean) {
    const query = tx
      .select()
      .from(invoices)
      .where(and(eq(invoices.organizationId, org), eq(invoices.id, id)));
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw invoiceNotFound();
    return row;
  }

  private async payment(tx: Transaction, org: string, invoiceId: string, paymentId: string) {
    const [row] = await tx
      .select()
      .from(payments)
      .where(
        and(
          eq(payments.organizationId, org),
          eq(payments.invoiceId, invoiceId),
          eq(payments.id, paymentId),
        ),
      );
    if (!row) throw paymentNotFound();
    return row;
  }

  private async onlineOf(tx: Transaction, payment: PaymentRow) {
    if (!payment.onlinePaymentId) return null;
    const [row] = await tx
      .select()
      .from(onlinePayments)
      .where(
        and(
          eq(onlinePayments.organizationId, payment.organizationId),
          eq(onlinePayments.id, payment.onlinePaymentId),
        ),
      );
    return row ?? null;
  }

  /** What is already refunded plus what open requests hold. */
  private async held(tx: Transaction, org: string, paymentId: string, except?: string) {
    const [{ refunded }] = (await tx
      .select({ refunded: sql<string>`coalesce(sum(${paymentRefunds.amountMinor}), 0)::text` })
      .from(paymentRefunds)
      .where(
        and(eq(paymentRefunds.organizationId, org), eq(paymentRefunds.paymentId, paymentId)),
      )) as [{ refunded: string }];
    const [{ pending }] = (await tx
      .select({ pending: sql<string>`coalesce(sum(${refundRequests.amountMinor}), 0)::text` })
      .from(refundRequests)
      .where(
        and(
          eq(refundRequests.organizationId, org),
          eq(refundRequests.paymentId, paymentId),
          inArray(refundRequests.status, [...OPEN]),
          except ? sql`${refundRequests.id} <> ${except}` : undefined,
        ),
      )) as [{ pending: string }];
    return BigInt(refunded) + BigInt(pending);
  }

  private async checkAmount(
    tx: Transaction,
    org: string,
    payment: PaymentRow,
    amountMinor: bigint,
    kind: 'refund' | 'reversal',
    digits: number,
    except?: string,
  ) {
    const held = await this.held(tx, org, payment.id, except);
    const check = checkRefund(payment.amountMinor, held, amountMinor);
    if (check.ok) return;
    if (check.code === 'amount_not_positive') {
      throw invalid('body.amount', 'amount_not_positive', 'Enter an amount above zero');
    }
    const left = fromMinor(payment.amountMinor - held, digits);
    throw except
      ? new ApiError(
          409,
          'exceeds_payment',
          `Only ${left} of this payment is left to refund now; turn this request down and ask for less.`,
        )
      : invalid(
          'body.amount',
          'exceeds_payment',
          `The most you can ${kind === 'refund' ? 'refund' : 'reverse'} is ${left}`,
        );
  }

  private async threshold(tx: Transaction, org: string): Promise<string | null> {
    const [row] = await tx
      .select({ threshold: organizationSettings.refundApprovalThreshold })
      .from(organizationSettings)
      .where(eq(organizationSettings.organizationId, org));
    return row?.threshold == null ? null : normalizeDecimal(row.threshold);
  }

  private async replayed(tx: Transaction, org: string, paymentId: string, key: string) {
    const [refund] = await tx
      .select({ paymentId: paymentRefunds.paymentId })
      .from(paymentRefunds)
      .where(and(eq(paymentRefunds.organizationId, org), eq(paymentRefunds.idempotencyKey, key)));
    const [request] = await tx
      .select({ paymentId: refundRequests.paymentId })
      .from(refundRequests)
      .where(and(eq(refundRequests.organizationId, org), eq(refundRequests.idempotencyKey, key)));
    const found = refund ?? request;
    if (!found) return false;
    if (found.paymentId !== paymentId) {
      throw new ApiError(409, 'idempotency_conflict', 'This refund was already recorded.');
    }
    return true;
  }

  private async lockRequest(tx: Transaction, org: string, invoiceId: string, requestId: string) {
    const [row] = await tx
      .select()
      .from(refundRequests)
      .where(
        and(
          eq(refundRequests.organizationId, org),
          eq(refundRequests.invoiceId, invoiceId),
          eq(refundRequests.id, requestId),
        ),
      )
      .for('update');
    if (!row) throw requestNotFound();
    if (row.status !== 'awaiting_approval') {
      throw new ApiError(
        409,
        'refund_not_awaiting_approval',
        'This refund is no longer waiting for approval. Reload to see where it stands.',
      );
    }
    return row;
  }

  private decisionAllowed(
    tenant: TenantContext,
    request: RequestRow,
    decision: 'approve' | 'reject',
  ) {
    const check = refundDecisionAllowed({
      decision,
      requestedByUserId: request.requestedByUserId,
      deciderUserId: tenant.userId,
      deciderCanApprove: tenant.permissions.has('payment.refund.approve'),
    });
    if (check.ok) return;
    throw check.code === 'own_request'
      ? new ApiError(
          409,
          'own_refund_request',
          'Someone else has to approve a refund you asked for.',
        )
      : new ApiError(
          409,
          'not_refund_approver',
          'Only people who approve refunds can turn this request down.',
        );
  }

  private async insertRefund(
    tx: Transaction,
    recordedByUserId: string | null,
    values: Omit<typeof paymentRefunds.$inferInsert, 'recordedByUserId'>,
  ): Promise<string> {
    // The payment_refunds_apply trigger lowers paid_minor in the same statement.
    const [row] = await tx
      .insert(paymentRefunds)
      .values({ ...values, recordedByUserId })
      .returning({ id: paymentRefunds.id });
    return row!.id;
  }

  private async today(tx: Transaction, org: string) {
    const [{ today }] = (
      await tx.execute<{ today: string }>(sql`select ${orgToday(org)}::text as today`)
    ).rows as [{ today: string }];
    return today;
  }

  private audit(
    tx: Transaction,
    actor: AuditActor,
    action: string,
    invoice: InvoiceRow,
    metadata: Record<string, unknown>,
  ) {
    return recordAuditEvent(tx, {
      organizationId: invoice.organizationId,
      actor,
      action,
      entityType: 'invoice',
      entityId: invoice.id,
      ...(actor.type === 'user' ? { request: currentRequestContext() } : {}),
      metadata: { customerId: invoice.customerId, number: invoice.number, ...metadata },
    });
  }

  private invoiceUrl(invoiceId: string) {
    return `${this.config.publicUrl.replace(/\/$/, '')}/app/invoices/${invoiceId}`;
  }

  private async orgName(tx: Transaction, org: string) {
    const [row] = await tx
      .select({ name: organizations.displayName })
      .from(organizations)
      .where(eq(organizations.id, org));
    return row?.name ?? '';
  }

  private async notifyApprovers(
    tx: Transaction,
    invoice: InvoiceRow,
    request: RequestRow,
    requesterId: string,
  ) {
    const org = invoice.organizationId;
    const approvers = (await staffWithPermission(tx, org, 'payment.refund.approve')).filter(
      (s) => s.userId !== requesterId,
    );
    if (approvers.length === 0) return;
    const [requester] = await activeStaff(tx, org, [requesterId]);
    const organizationDisplayName = await this.orgName(tx, org);
    for (const approver of approvers) {
      await queueNotification(tx, {
        organizationId: org,
        template: 'refund_update',
        eventType: 'refund.update_email_requested',
        aggregateType: 'invoice',
        aggregateId: invoice.id,
        recipient: { email: approver.email, userId: approver.userId },
        entity: { type: 'invoice', id: invoice.id },
        inApp: {
          headline: `${requester?.name ?? 'A colleague'} asks you to approve a refund on invoice ${invoice.number}.`,
          path: `/app/invoices/${invoice.id}`,
        },
        payload: {
          organizationDisplayName,
          recipientName: approver.name,
          event: 'approval_needed',
          invoiceNumber: invoice.number,
          amount: fromMinor(request.amountMinor, currencyMinorDigits(request.currency)),
          currency: request.currency,
          requestedByName: requester?.name ?? null,
          detail: request.reason,
          invoiceUrl: this.invoiceUrl(invoice.id),
        },
      });
    }
  }

  private async notifyRequester(
    tx: Transaction,
    invoice: InvoiceRow,
    request: RequestRow,
    event: 'failed' | 'rejected',
    detail: string,
  ) {
    const org = invoice.organizationId;
    const [requester] = await activeStaff(tx, org, [request.requestedByUserId]);
    if (!requester) return;
    await queueNotification(tx, {
      organizationId: org,
      template: 'refund_update',
      eventType: 'refund.update_email_requested',
      aggregateType: 'invoice',
      aggregateId: invoice.id,
      recipient: { email: requester.email, userId: requester.userId },
      entity: { type: 'invoice', id: invoice.id },
      inApp: {
        headline:
          event === 'rejected'
            ? `Your refund on invoice ${invoice.number} was not approved.`
            : `Your refund on invoice ${invoice.number} did not go through.`,
        path: `/app/invoices/${invoice.id}`,
      },
      payload: {
        organizationDisplayName: await this.orgName(tx, org),
        recipientName: requester.name,
        event,
        invoiceNumber: invoice.number,
        amount: fromMinor(request.amountMinor, currencyMinorDigits(request.currency)),
        currency: request.currency,
        requestedByName: null,
        detail,
        invoiceUrl: this.invoiceUrl(invoice.id),
      },
    });
  }
}

const user = (tenant: TenantContext): AuditActor => ({ type: 'user', userId: tenant.userId });

function amountToMinor(amount: string, digits: number) {
  if (!/^\d+(\.\d+)?$/.test(amount) || (amount.split('.')[1]?.length ?? 0) > digits) {
    throw invalid(
      'body.amount',
      'invalid_amount',
      digits === 0 ? 'Enter a whole amount' : `Use at most ${digits} decimal places`,
    );
  }
  return toMinor(amount, digits);
}
