import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type {
  Invoice,
  InvoiceDocument,
  InvoiceShared,
  IssueInvoiceInput,
  PublicInvoice,
  ShareInvoiceInput,
} from '@fsm/contracts';
import {
  balanceMinor,
  currencyMinorDigits,
  owedMinor,
  fromMinor,
  invoiceDisplayStatus,
  toMinor,
  type InvoiceLifecycle,
} from '@fsm/domain';
import {
  and,
  asc,
  creditNotes,
  paymentRefunds,
  queueNotification,
  eq,
  invoiceLinks,
  invoices,
  isNull,
  jobs,
  organizations,
  organizationSettings,
  payments,
  quoteDeposits,
  quotes,
  recordAuditEvent,
  sql,
  withTenant,
  type DatabaseHandle,
  type PostalAddress,
  type Transaction,
} from '@fsm/database';
import { ApiError, RequestValidationError } from '../../common/api-error.js';
import { organizationFormatter } from '../../common/display-format.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { APP_CONFIG, type AppConfig } from '../../config.js';
import { DATABASE } from '../../database/database.module.js';
import { ObjectStorage, STORAGE } from '../../storage/storage.js';
import { PaymentAccountsService } from '../payments/payment-accounts.service.js';
import { PAYMENT_PROVIDER, type PaymentProviderAdapter } from '../payments/payment-provider.js';
import { renderDocumentPdf } from '../quotes/quote-pdf.js';
import {
  ids,
  invoiceConflict,
  InvoicesService,
  orgToday,
  revokeInvoiceLinks,
} from './invoices.service.js';

/**
 * What is stored in invoices.document: the document with the logo's storage key.
 * Invoices issued before date formats were snapshotted have no `dateFormat`.
 */
type InvoiceSnapshot = Omit<InvoiceDocument, 'business' | 'dateFormat'> & {
  dateFormat?: InvoiceDocument['dateFormat'];
  business: Omit<InvoiceDocument['business'], 'logoUrl'> & { logoKey: string | null };
};

const linkNotFound = () =>
  new ApiError(
    404,
    'link_not_found',
    'This link is no longer valid. Ask the business for a new one.',
  );
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** Issuing, customer links, PDFs and the customer page (FIN-002, CUS-002). */
@Injectable()
export class InvoiceSharingService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(InvoicesService) private readonly invoices: InvoicesService,
    @Inject(STORAGE) private readonly storage: ObjectStorage,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(PAYMENT_PROVIDER) private readonly paymentProvider: PaymentProviderAdapter | null,
    @Inject(PaymentAccountsService) private readonly paymentAccounts: PaymentAccountsService,
  ) {}

  /** The customer-facing document; internal notes and costs are deliberately not copied. */
  private async snapshot(
    tx: Transaction,
    organizationId: string,
    invoice: Invoice,
    issueDate: string,
    issued: boolean,
  ): Promise<InvoiceSnapshot> {
    const [org] = await tx
      .select({
        name: organizations.displayName,
        locale: organizations.locale,
        dateFormat: organizationSettings.dateFormat,
        address: organizationSettings.serviceAddress,
        contactEmail: organizationSettings.contactEmail,
        invoiceEmail: organizationSettings.invoiceEmail,
        contactPhone: organizationSettings.contactPhone,
        invoicePhone: organizationSettings.invoicePhone,
        taxRegistrationNumber: organizationSettings.taxRegistrationNumber,
        footer: organizationSettings.documentFooter,
        logoKey: organizationSettings.logoKey,
      })
      .from(organizations)
      .innerJoin(organizationSettings, eq(organizationSettings.organizationId, organizations.id))
      .where(eq(organizations.id, organizationId));
    return {
      issued,
      number: invoice.number,
      title: invoice.title,
      currency: invoice.currency,
      locale: org!.locale,
      dateFormat: org!.dateFormat,
      issueDate,
      dueDate: invoice.dueDate,
      taxRate: invoice.taxRate,
      jobNumber: invoice.job?.number ?? null,
      business: {
        name: org!.name,
        address: (org!.address as PostalAddress | null) ?? null,
        email: org!.invoiceEmail ?? org!.contactEmail ?? null,
        phone: org!.invoicePhone ?? org!.contactPhone ?? null,
        taxRegistrationNumber: org!.taxRegistrationNumber ?? null,
        footer: org!.footer ?? null,
        logoKey: org!.logoKey ?? null,
      },
      customer: { name: invoice.customer.name, location: invoice.serviceLocation.label },
      message: invoice.message,
      terms: invoice.terms,
      lines: invoice.lines.map((l) => ({
        itemType: l.itemType,
        name: l.name,
        description: l.description,
        unit: l.unit,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        taxTreatment: l.taxTreatment,
        lineTotal: l.lineTotal,
      })),
      totals: invoice.totals,
    };
  }

  private async present(snapshot: InvoiceSnapshot): Promise<InvoiceDocument> {
    const { logoKey, ...business } = snapshot.business;
    const logoUrl =
      logoKey && (await this.storage.head(logoKey))
        ? await this.storage.presignDownload(logoKey)
        : null;
    return {
      ...snapshot,
      dateFormat: snapshot.dateFormat ?? 'locale',
      business: { ...business, logoUrl },
    };
  }

  /** The issued document, or a preview built from the draft. */
  private async documentOf(tx: Transaction, tenant: TenantContext, invoice: Invoice) {
    if (invoice.lifecycle !== 'draft') {
      const [row] = await tx
        .select({ document: invoices.document })
        .from(invoices)
        .where(
          and(eq(invoices.organizationId, tenant.organizationId), eq(invoices.id, invoice.id)),
        );
      if (row?.document) return row.document as InvoiceSnapshot;
    }
    const [{ today }] = (
      await tx.execute<{ today: string }>(
        sql`select ${orgToday(tenant.organizationId)}::text as today`,
      )
    ).rows as [{ today: string }];
    return this.snapshot(tx, tenant.organizationId, invoice, invoice.issueDate ?? today, false);
  }

  document(tenant: TenantContext, id: string): Promise<InvoiceDocument> {
    return this.invoices.tx(tenant, async (tx) => {
      const invoice = await this.invoices.load(tx, tenant, id);
      return this.present(await this.documentOf(tx, tenant, invoice));
    });
  }

  private async pdf(
    snapshot: InvoiceSnapshot,
    paid: string,
    balance: string,
    credited = '0',
  ): Promise<{ filename: string; body: Buffer }> {
    let logo: Buffer | null = null;
    const key = snapshot.business.logoKey;
    if (key) {
      const head = await this.storage.head(key);
      if (head && ['image/png', 'image/jpeg'].includes(head.contentType ?? '')) {
        logo = Buffer.from(await this.storage.readPrefix(key, head.size));
      }
    }
    const paidSomething = !/^0(\.0+)?$/.test(paid);
    const creditedSomething = !/^0(\.0+)?$/.test(credited);
    return {
      filename: `${snapshot.number.replace(/[^\w-]/g, '')}${snapshot.issued ? '' : '-preview'}.pdf`,
      body: await renderDocumentPdf(snapshot, logo, {
        heading: `Invoice ${snapshot.number}`,
        facts: (date) => [
          ...(snapshot.issued ? [] : ['Preview — not yet issued']),
          `Issued ${date(snapshot.issueDate)}`,
          `Due ${date(snapshot.dueDate)}`,
          ...(snapshot.jobNumber ? [`Job ${snapshot.jobNumber}`] : []),
        ],
        preparedFor: 'Bill to',
        extraTotals: snapshot.issued
          ? [
              ...(creditedSomething ? [{ label: 'Credited', amount: credited }] : []),
              ...(paidSomething ? [{ label: 'Paid', amount: paid }] : []),
              { label: 'Balance due', amount: balance, bold: true },
            ]
          : [],
      }),
    };
  }

  pdfFor(tenant: TenantContext, id: string) {
    return this.invoices.tx(tenant, async (tx) => {
      const invoice = await this.invoices.load(tx, tenant, id);
      return this.pdf(
        await this.documentOf(tx, tenant, invoice),
        invoice.paid,
        invoice.balance,
        invoice.credited,
      );
    });
  }

  issue(tenant: TenantContext, id: string, input: IssueInvoiceInput): Promise<InvoiceShared> {
    return this.invoices.tx(tenant, async (tx) => {
      const invoice = await this.invoices.lockAndLoad(tx, tenant, id);
      if (invoice.version !== input.version) throw invoiceConflict();
      if (invoice.lifecycle !== 'draft') {
        throw new ApiError(
          409,
          'invalid_transition',
          invoice.lifecycle === 'void'
            ? 'A void invoice cannot be issued.'
            : 'This invoice is already issued.',
        );
      }
      if (invoice.lines.length === 0) {
        throw new RequestValidationError([
          { path: 'body', code: 'invoice_empty', message: 'Add at least one line before issuing' },
        ]);
      }
      const [{ today }] = (
        await tx.execute<{ today: string }>(
          sql`select ${orgToday(tenant.organizationId)}::text as today`,
        )
      ).rows as [{ today: string }];
      if (invoice.dueDate < today) {
        throw new ApiError(
          409,
          'due_date_passed',
          'The due date has passed. Edit the invoice before issuing it.',
        );
      }
      // FIN-002: freeze the customer-facing document; the trigger keeps it unchanged from now.
      const document = await this.snapshot(tx, tenant.organizationId, invoice, today, true);
      await tx
        .update(invoices)
        .set({
          lifecycle: 'issued',
          issueDate: today,
          document,
          issuedAt: sql`now()`,
          issuedByUserId: tenant.userId,
          version: sql`${invoices.version} + 1`,
        })
        .where(and(eq(invoices.organizationId, tenant.organizationId), eq(invoices.id, id)));
      const deposit = await this.applyDeposit(tx, tenant, invoice, today);
      const issued = await this.invoices.load(tx, tenant, id);
      const shared = await this.createLink(tx, tenant, issued, input.email);
      await this.invoices.audit(tx, tenant, 'invoice.issued', ids(invoice), {
        total: invoice.total,
        dueDate: invoice.dueDate,
        emailed: shared.emailed,
        ...(deposit ? { depositApplied: deposit } : {}),
      });
      return { ...shared, invoice: await this.invoices.load(tx, tenant, id) };
    });
  }

  /**
   * QUO-007 / FIN-008: the deposit recorded on the job's quote becomes a payment on the job's
   * whole-job invoice when it is issued, so the agreed value is billed once. Visit invoices leave
   * it alone, and so do progress invoices: the deposit counts against the final invoice (FIN-008).
   * Never more than the invoice total.
   */
  private async applyDeposit(
    tx: Transaction,
    tenant: TenantContext,
    invoice: Invoice,
    today: string,
  ): Promise<string | null> {
    if (!invoice.job || invoice.visitId || invoice.progress) return null;
    const org = tenant.organizationId;
    const [row] = await tx
      .select({ deposit: quoteDeposits, quoteNumber: quotes.number })
      .from(quoteDeposits)
      .innerJoin(jobs, and(eq(jobs.organizationId, org), eq(jobs.quoteId, quoteDeposits.quoteId)))
      .innerJoin(quotes, and(eq(quotes.organizationId, org), eq(quotes.id, quoteDeposits.quoteId)))
      .where(
        and(
          eq(quoteDeposits.organizationId, org),
          eq(jobs.id, invoice.job.id),
          isNull(quoteDeposits.appliedInvoiceId),
        ),
      )
      .for('update', { of: quoteDeposits });
    if (!row) return null;
    const digits = currencyMinorDigits(invoice.currency);
    const totalMinor = toMinor(invoice.total, digits);
    const amountMinor = row.deposit.amountMinor < totalMinor ? row.deposit.amountMinor : totalMinor;
    if (amountMinor <= 0n) return null;
    const [payment] = await tx
      .insert(payments)
      .values({
        organizationId: org,
        invoiceId: invoice.id,
        amountMinor,
        currency: invoice.currency,
        method: row.deposit.method,
        receivedOn: row.deposit.receivedOn <= today ? row.deposit.receivedOn : today,
        reference: row.deposit.reference,
        notes: `Deposit for quote ${row.quoteNumber}`,
        idempotencyKey: randomUUID(),
        recordedByUserId: tenant.userId,
      })
      .returning({ id: payments.id });
    await tx
      .update(quoteDeposits)
      .set({ appliedInvoiceId: invoice.id, appliedPaymentId: payment!.id, appliedAt: sql`now()` })
      .where(eq(quoteDeposits.id, row.deposit.id));
    return fromMinor(amountMinor, digits);
  }

  share(tenant: TenantContext, id: string, input: ShareInvoiceInput): Promise<InvoiceShared> {
    return this.invoices.tx(tenant, async (tx) => {
      const invoice = await this.invoices.lockAndLoad(tx, tenant, id);
      if (invoice.lifecycle !== 'issued') {
        throw new ApiError(
          409,
          'invoice_not_issued',
          invoice.lifecycle === 'void'
            ? 'Void invoices cannot be shared.'
            : 'Issue the invoice before sharing a link.',
        );
      }
      const shared = await this.createLink(tx, tenant, invoice, input.email);
      await this.invoices.audit(tx, tenant, 'invoice.link_shared', ids(invoice), {
        emailed: shared.emailed,
      });
      return { ...shared, invoice: await this.invoices.load(tx, tenant, id) };
    });
  }

  revokeLink(tenant: TenantContext, id: string): Promise<Invoice> {
    return this.invoices.tx(tenant, async (tx) => {
      const invoice = await this.invoices.load(tx, tenant, id);
      const revoked = await revokeInvoiceLinks(tx, tenant.organizationId, id);
      if (revoked.length > 0) {
        await this.invoices.audit(tx, tenant, 'invoice.link_revoked', ids(invoice));
      }
      return this.invoices.load(tx, tenant, id);
    });
  }

  /** Replaces the customer link and, if asked, queues the email. */
  private async createLink(
    tx: Transaction,
    tenant: TenantContext,
    invoice: Invoice,
    email: string | null,
  ): Promise<{ customerUrl: string; emailed: boolean }> {
    await revokeInvoiceLinks(tx, tenant.organizationId, invoice.id);
    const token = randomBytes(32).toString('base64url');
    const [link] = await tx
      .insert(invoiceLinks)
      .values({
        organizationId: tenant.organizationId,
        invoiceId: invoice.id,
        tokenHash: hashToken(token),
        createdByUserId: tenant.userId,
      })
      .returning({ id: invoiceLinks.id });
    // The fragment never reaches servers or Referer headers, keeping the token out of logs.
    const customerUrl = `${this.config.publicUrl.replace(/\/$/, '')}/portal/invoice#${token}`;
    if (email) {
      const [org] = await tx
        .select({ name: organizations.displayName, locale: organizations.locale })
        .from(organizations)
        .where(eq(organizations.id, tenant.organizationId));
      const balance = new Intl.NumberFormat(org!.locale, {
        style: 'currency',
        currency: invoice.currency,
      }).format(invoice.balance as unknown as number);
      await queueNotification(tx, {
        organizationId: tenant.organizationId,
        template: 'invoice',
        eventType: 'invoice.email_requested',
        aggregateType: 'invoice',
        aggregateId: invoice.id,
        recipient: { email, customerId: invoice.customer.id },
        entity: { type: 'invoice', id: invoice.id },
        payload: {
          organizationDisplayName: org!.name,
          invoiceNumber: invoice.number,
          title: invoice.title,
          balance,
          dueDate: (await organizationFormatter(tx, tenant.organizationId)).day(
            invoice.dueDate,
            'long',
          ),
          viewUrl: customerUrl,
          linkId: link!.id,
        },
      });
    }
    return { customerUrl, emailed: Boolean(email) };
  }

  // ---- Customer (CUS-002) ----------------------------------------------------------------------

  private async resolveLink(token: string) {
    const result = await this.database.db.execute<{
      organization_id: string;
      invoice_id: string;
      link_id: string;
    }>(sql`select * from invoice_link_lookup(${hashToken(token)})`);
    const row = result.rows[0];
    if (!row) throw linkNotFound();
    return { organizationId: row.organization_id, invoiceId: row.invoice_id, linkId: row.link_id };
  }

  private async publicState(tx: Transaction, organizationId: string, invoiceId: string) {
    const [row] = await tx
      .select({
        invoice: invoices,
        today: sql<string>`${orgToday(organizationId)}::text`,
      })
      .from(invoices)
      .where(and(eq(invoices.organizationId, organizationId), eq(invoices.id, invoiceId)));
    if (!row || row.invoice.lifecycle !== 'issued' || !row.invoice.document) throw linkNotFound();
    const i = row.invoice;
    const digits = currencyMinorDigits(i.currency);
    const paymentRows = await tx
      .select({ amountMinor: payments.amountMinor, receivedOn: payments.receivedOn })
      .from(payments)
      .where(and(eq(payments.organizationId, organizationId), eq(payments.invoiceId, invoiceId)))
      .orderBy(asc(payments.id));
    const refundRows = await tx
      .select({
        kind: paymentRefunds.kind,
        amountMinor: paymentRefunds.amountMinor,
        refundedOn: paymentRefunds.refundedOn,
      })
      .from(paymentRefunds)
      .where(
        and(
          eq(paymentRefunds.organizationId, organizationId),
          eq(paymentRefunds.invoiceId, invoiceId),
        ),
      )
      .orderBy(asc(paymentRefunds.createdAt), asc(paymentRefunds.id));
    const creditRows = await tx
      .select()
      .from(creditNotes)
      .where(
        and(eq(creditNotes.organizationId, organizationId), eq(creditNotes.invoiceId, invoiceId)),
      )
      .orderBy(asc(creditNotes.sequence));
    const status = invoiceDisplayStatus({
      lifecycle: i.lifecycle as InvoiceLifecycle,
      totalMinor: i.totalMinor,
      paidMinor: i.paidMinor,
      creditedMinor: i.creditedMinor,
      dueDate: i.dueDate,
      today: row.today,
    }) as PublicInvoice['status'];
    return {
      row: i,
      snapshot: i.document as InvoiceSnapshot,
      status,
      credited: fromMinor(i.creditedMinor, digits),
      paid: fromMinor(i.paidMinor, digits),
      balance: fromMinor(
        balanceMinor(owedMinor(i.totalMinor, i.creditedMinor), i.paidMinor),
        digits,
      ),
      payments: paymentRows.map((p) => ({
        amount: fromMinor(p.amountMinor, digits),
        receivedOn: p.receivedOn,
      })),
      refunds: refundRows.map((r) => ({
        kind: r.kind,
        amount: fromMinor(r.amountMinor, digits),
        refundedOn: r.refundedOn,
      })),
      creditNotes: creditRows.map((c) => ({
        number: c.number,
        amount: fromMinor(c.amountMinor, digits),
        issuedOn: c.issuedOn,
        reason: c.reason,
      })),
    };
  }

  async publicView(token: string): Promise<PublicInvoice> {
    const link = await this.resolveLink(token);
    return withTenant(this.database.db, { organizationId: link.organizationId }, async (tx) => {
      const state = await this.publicState(tx, link.organizationId, link.invoiceId);
      await tx
        .update(invoiceLinks)
        .set({ lastUsedAt: sql`now()` })
        .where(eq(invoiceLinks.id, link.linkId));
      const [viewed] = await tx
        .update(invoices)
        .set({
          firstViewedAt: sql`coalesce(${invoices.firstViewedAt}, now())`,
          lastViewedAt: sql`now()`,
        })
        .where(
          and(eq(invoices.organizationId, link.organizationId), eq(invoices.id, link.invoiceId)),
        )
        .returning({
          firstViewedAt: invoices.firstViewedAt,
          lastViewedAt: invoices.lastViewedAt,
        });
      if (viewed && viewed.firstViewedAt?.getTime() === viewed.lastViewedAt?.getTime()) {
        await recordAuditEvent(tx, {
          organizationId: link.organizationId,
          actor: { type: 'customer' },
          action: 'invoice.viewed',
          entityType: 'invoice',
          entityId: link.invoiceId,
          request: currentRequestContext(),
          metadata: { customerId: state.row.customerId, number: state.row.number },
        });
      }
      return {
        document: await this.present(state.snapshot),
        status: state.status,
        credited: state.credited,
        paid: state.paid,
        balance: state.balance,
        payments: state.payments,
        refunds: state.refunds,
        creditNotes: state.creditNotes,
        canPayOnline: await this.canPayOnline(tx, link.organizationId, state.balance),
      };
    });
  }

  /**
   * CUS-003: a provider is configured, the business turned online payments on, money is owed and,
   * with Stripe, the business's own Stripe account can take card payments (D-4).
   */
  private async canPayOnline(tx: Transaction, organizationId: string, balance: string) {
    if (!this.paymentProvider || /^0(\.0+)?$/.test(balance)) return false;
    const [row] = await tx
      .select({ enabled: organizationSettings.onlinePayments })
      .from(organizationSettings)
      .where(eq(organizationSettings.organizationId, organizationId));
    if (!row?.enabled) return false;
    return this.paymentAccounts.canTakePayments(tx, organizationId);
  }

  async publicPdf(token: string) {
    const link = await this.resolveLink(token);
    return withTenant(this.database.db, { organizationId: link.organizationId }, async (tx) => {
      const state = await this.publicState(tx, link.organizationId, link.invoiceId);
      return this.pdf(state.snapshot, state.paid, state.balance, state.credited);
    });
  }
}
