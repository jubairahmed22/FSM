import { Inject, Injectable } from '@nestjs/common';
import type {
  CreateQuoteInput,
  Quote,
  DocumentLineInput,
  QuoteLineInput,
  QuoteListQuery,
  QuoteDepositStatus,
  RecordQuoteDepositInput,
  QuoteSummary,
  DepositRule,
  UpdateQuoteInput,
  VoidQuoteInput,
} from '@fsm/contracts';
import {
  checkQuoteAction,
  computeTotals,
  depositMinor,
  depositRuleProblem,
  toMinor,
  currencyMinorDigits,
  formatTotals,
  fromMinor,
  normalizeDecimal,
  OPEN_QUOTE_STATUSES,
  type DocumentTotals,
  type RequestStatus,
  type TotalsLine,
  type TotalsProblem,
} from '@fsm/domain';
import {
  allocateDocumentNumber,
  and,
  asc,
  catalogItems,
  customers,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  or,
  organizations,
  organizationSettings,
  invoices,
  quoteDeposits,
  quoteLineItems,
  quoteLinks,
  quoteResponses,
  quotes,
  recordAuditEvent,
  requests,
  serviceLocations,
  sql,
  users,
  withTenant,
  type DatabaseHandle,
  type SQL,
  type Transaction,
  customerBranchId,
} from '@fsm/database';
import { ApiError, RequestValidationError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { DATABASE } from '../../database/database.module.js';
import { resolveCustomerPrices } from '../catalog/price-books.service.js';
import { likeEscape } from '../customers/customer-rules.js';
import { internalApprovalOf } from './quote-approval.js';

/** The organization's calendar date. */
const orgToday = (organizationId: string) =>
  sql<string>`(now() at time zone (select timezone from organizations where id = ${organizationId}))::date`;

const notFound = () => new ApiError(404, 'quote_not_found', 'Quote not found.');
const conflict = () =>
  new ApiError(
    409,
    'edit_conflict',
    'Someone else changed this quote while you were editing. Reload to see their changes.',
  );
const invalid = (path: string, code: string, message: string) =>
  new RequestValidationError([{ path, code, message }]);

/** Requests in these statuses move to `quoted` when a quote is created from them (C-5). */
const QUOTABLE_REQUEST: readonly RequestStatus[] = ['new', 'contacted', 'qualified', 'quoted'];

const problemMessages = (noun: string): Record<TotalsProblem['code'], string> => ({
  invalid_quantity: 'Quantity must be above zero',
  invalid_unit_price: 'Enter a price of zero or more',
  invalid_tax_rate: 'Enter a percentage between 0 and 100',
  discount_exceeds_subtotal: `Discounts cannot be larger than the rest of the ${noun}`,
  total_too_large: `The ${noun} total is too large`,
  optional_discount: 'A discount cannot be optional',
});

const LINE_FIELD = {
  invalid_quantity: 'quantity',
  invalid_unit_price: 'unitPrice',
  optional_discount: 'optional',
} as const;

/** Server-side totals of priced lines (C-11), with problems mapped to 422 field paths. */
export function totalsOrThrow(
  lines: readonly TotalsLine[],
  taxRate: string,
  digits: number,
  noun = 'quote',
): DocumentTotals {
  const messages = problemMessages(noun);
  const result = computeTotals(lines, taxRate, digits);
  if (result.ok) return result.totals;
  throw new RequestValidationError(
    result.problems.map((p) => ({
      path:
        p.index !== null
          ? `body.lines.${p.index}.${LINE_FIELD[p.code]}`
          : p.code === 'invalid_tax_rate'
            ? 'body.taxRate'
            : 'body.lines',
      code: p.code,
      message: messages[p.code],
    })),
  );
}

/** A service location must be an active location of the customer. */
export async function validateServiceLocation(
  tx: Transaction,
  tenant: TenantContext,
  customerId: string,
  serviceLocationId: string,
) {
  const [location] = await tx
    .select({ customerId: serviceLocations.customerId, status: serviceLocations.status })
    .from(serviceLocations)
    .where(
      and(
        eq(serviceLocations.organizationId, tenant.organizationId),
        eq(serviceLocations.id, serviceLocationId),
      ),
    );
  if (!location || location.customerId !== customerId || location.status !== 'active') {
    throw invalid(
      'body.serviceLocationId',
      'invalid_location',
      "Choose one of this customer's active locations",
    );
  }
}

/** Internal costs of the referenced catalog items, which must belong to this organization. */
export async function catalogCosts(
  tx: Transaction,
  tenant: TenantContext,
  lines: readonly DocumentLineInput[],
): Promise<Map<string, string | null>> {
  const ids = [...new Set(lines.map((l) => l.catalogItemId).filter((v) => v !== null))];
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({ id: catalogItems.id, internalCost: catalogItems.internalCost })
    .from(catalogItems)
    .where(
      and(eq(catalogItems.organizationId, tenant.organizationId), inArray(catalogItems.id, ids)),
    );
  const costs = new Map(rows.map((r) => [r.id, r.internalCost]));
  lines.forEach((line, index) => {
    if (line.catalogItemId && !costs.has(line.catalogItemId)) {
      throw invalid(`body.lines.${index}.catalogItemId`, 'invalid_item', 'Unknown catalog item');
    }
  });
  return costs;
}

/** Quotes (QUO-001/002, REQ-003). Lifecycle rules come from @fsm/domain (PRD 7.2). */
@Injectable()
export class QuotesService {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  private tx<T>(tenant: TenantContext, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(this.database.db, tenant, fn);
  }

  private audit(
    tx: Transaction,
    tenant: TenantContext,
    action: string,
    entity: { type: 'quote' | 'request'; id: string; customerId: string },
    metadata: Record<string, unknown> = {},
  ) {
    return recordAuditEvent(tx, {
      organizationId: tenant.organizationId,
      actor: { type: 'user', userId: tenant.userId },
      action,
      entityType: entity.type,
      entityId: entity.id,
      request: currentRequestContext(),
      // customerId puts the event on the customer's timeline (CRM-003).
      metadata: { customerId: entity.customerId, ...metadata },
    });
  }

  private select(tx: Transaction) {
    return tx
      .select({
        quote: quotes,
        customerName: customers.displayName,
        requestNumber: requests.number,
        createdByName: sql<
          string | null
        >`(select u.name from users u where u.id = "quotes"."created_by_user_id")`,
        location: {
          name: serviceLocations.name,
          line1: serviceLocations.line1,
          city: serviceLocations.city,
        },
      })
      .from(quotes)
      .innerJoin(customers, eq(customers.id, quotes.customerId))
      .innerJoin(serviceLocations, eq(serviceLocations.id, quotes.serviceLocationId))
      .leftJoin(requests, eq(requests.id, quotes.requestId))
      .$dynamic();
  }

  // ---- Reading -------------------------------------------------------------------------------

  list(tenant: TenantContext, query: QuoteListQuery) {
    return this.tx(tenant, async (tx) => {
      const conditions: (SQL | undefined)[] = [eq(quotes.organizationId, tenant.organizationId)];
      if (query.status === 'open')
        conditions.push(inArray(quotes.status, [...OPEN_QUOTE_STATUSES]));
      else if (query.status !== 'all') conditions.push(eq(quotes.status, query.status));
      if (query.customerId) conditions.push(eq(quotes.customerId, query.customerId));
      if (query.requestId) conditions.push(eq(quotes.requestId, query.requestId));
      if (query.q) {
        const pattern = `%${likeEscape(query.q)}%`;
        conditions.push(
          or(
            sql`${quotes.number} ilike ${pattern}`,
            sql`${quotes.title} ilike ${pattern}`,
            sql`${customers.displayName} ilike ${pattern}`,
          ),
        );
      }
      if (query.cursor) {
        if (!/^[0-9a-f-]{36}$/.test(query.cursor)) {
          throw invalid('query.cursor', 'invalid_cursor', 'Invalid cursor');
        }
        conditions.push(lt(quotes.id, query.cursor));
      }
      const rows = await this.select(tx)
        .where(and(...conditions))
        .orderBy(desc(quotes.id))
        .limit(query.limit + 1);
      const page = rows.slice(0, query.limit);
      return {
        data: page.map(summary),
        nextCursor: rows.length > query.limit ? page.at(-1)!.quote.id : null,
      };
    });
  }

  async load(tx: Transaction, tenant: TenantContext, id: string): Promise<Quote> {
    const [row] = await this.select(tx).where(
      and(eq(quotes.organizationId, tenant.organizationId), eq(quotes.id, id)),
    );
    if (!row) throw notFound();
    const lines = await tx
      .select()
      .from(quoteLineItems)
      .where(
        and(
          eq(quoteLineItems.organizationId, tenant.organizationId),
          eq(quoteLineItems.quoteId, id),
        ),
      )
      .orderBy(asc(quoteLineItems.position));
    const [link] = await tx
      .select({ createdAt: quoteLinks.createdAt, lastUsedAt: quoteLinks.lastUsedAt })
      .from(quoteLinks)
      .where(
        and(
          eq(quoteLinks.organizationId, tenant.organizationId),
          eq(quoteLinks.quoteId, id),
          isNull(quoteLinks.revokedAt),
        ),
      )
      .orderBy(desc(quoteLinks.id))
      .limit(1);
    const responses = await tx
      .select()
      .from(quoteResponses)
      .where(
        and(
          eq(quoteResponses.organizationId, tenant.organizationId),
          eq(quoteResponses.quoteId, id),
        ),
      )
      .orderBy(desc(quoteResponses.id));
    return {
      ...detail(row, lines, tenant.permissions.has('service.manage')),
      depositStatus: await this.depositStatus(tx, tenant, row.quote, responses),
      internalApproval: await internalApprovalOf(tx, tenant.organizationId, row.quote),
      link: link
        ? {
            createdAt: link.createdAt.toISOString(),
            lastUsedAt: link.lastUsedAt?.toISOString() ?? null,
          }
        : null,
      responses: responses.map((r) => presentResponse(r, row.quote.currency)),
    };
  }

  get(tenant: TenantContext, id: string) {
    return this.tx(tenant, (tx) => this.load(tx, tenant, id));
  }

  /**
   * QUO-007: where the deposit stands. Once approved, the amount is the one frozen on the
   * approval; before that it is worked out on the quote's current total.
   */
  private async depositStatus(
    tx: Transaction,
    tenant: TenantContext,
    q: typeof quotes.$inferSelect,
    responses: (typeof quoteResponses.$inferSelect)[],
  ): Promise<QuoteDepositStatus> {
    const digits = currencyMinorDigits(q.currency);
    const rule = depositRuleOf(q);
    const [record] = await tx
      .select({
        deposit: quoteDeposits,
        recordedByName: users.name,
        invoiceNumber: invoices.number,
      })
      .from(quoteDeposits)
      .leftJoin(users, eq(users.id, quoteDeposits.recordedByUserId))
      .leftJoin(
        invoices,
        and(
          eq(invoices.organizationId, quoteDeposits.organizationId),
          eq(invoices.id, quoteDeposits.appliedInvoiceId),
        ),
      )
      .where(
        and(
          eq(quoteDeposits.organizationId, tenant.organizationId),
          eq(quoteDeposits.quoteId, q.id),
        ),
      );
    const approval =
      q.status === 'approved' || q.status === 'converted'
        ? responses.find((r) => r.action === 'approved' && r.revision === q.issuedRevision)
        : undefined;
    const amountMinor = approval ? approval.depositMinor : depositMinor(rule, q.totalMinor, digits);
    const d = record?.deposit;
    return {
      state: d?.appliedInvoiceId
        ? 'applied'
        : d
          ? 'received'
          : amountMinor === null
            ? 'not_required'
            : approval
              ? 'due'
              : 'on_approval',
      amount: amountMinor === null ? null : fromMinor(amountMinor, digits),
      received: d
        ? {
            amount: fromMinor(d.amountMinor, digits),
            method: d.method,
            receivedOn: d.receivedOn,
            reference: d.reference,
            recordedBy:
              d.recordedByUserId && record?.recordedByName
                ? { id: d.recordedByUserId, name: record.recordedByName }
                : null,
          }
        : null,
      appliedTo:
        d?.appliedInvoiceId && record?.invoiceNumber
          ? { id: d.appliedInvoiceId, number: record.invoiceNumber }
          : null,
    };
  }

  // ---- Writing -------------------------------------------------------------------------------

  private async replaceLines(
    tx: Transaction,
    tenant: TenantContext,
    quoteId: string,
    customerId: string,
    lines: readonly QuoteLineInput[],
    totals: DocumentTotals,
  ) {
    const costs = await catalogCosts(tx, tenant, lines);
    // CAT-005: a catalog line whose price matches the customer's price book today records the
    // book; any other price is the catalog's own or entered by hand.
    const itemIds = [...new Set(lines.map((l) => l.catalogItemId).filter((v) => v !== null))];
    const resolved =
      itemIds.length === 0
        ? null
        : await resolveCustomerPrices(tx, tenant.organizationId, customerId, { itemIds });
    const bookOf = (line: QuoteLineInput) => {
      const match = resolved?.prices.find((p) => p.catalogItemId === line.catalogItemId);
      return match?.priceBook && normalizeDecimal(line.unitPrice) === match.unitPrice
        ? match.priceBook
        : null;
    };
    await tx
      .delete(quoteLineItems)
      .where(
        and(
          eq(quoteLineItems.organizationId, tenant.organizationId),
          eq(quoteLineItems.quoteId, quoteId),
        ),
      );
    if (lines.length === 0) return;
    await tx.insert(quoteLineItems).values(
      lines.map((line, position) => ({
        ...line,
        organizationId: tenant.organizationId,
        quoteId,
        position,
        unitCost: line.catalogItemId ? (costs.get(line.catalogItemId) ?? null) : null,
        priceBookId: bookOf(line)?.id ?? null,
        priceBookName: bookOf(line)?.name ?? null,
        lineTotalMinor: totals.lines[position]!,
      })),
    );
  }

  create(tenant: TenantContext, input: CreateQuoteInput): Promise<Quote> {
    return this.tx(tenant, async (tx) => {
      const [customer] = await tx
        .select({ status: customers.status })
        .from(customers)
        .where(
          and(
            eq(customers.organizationId, tenant.organizationId),
            eq(customers.id, input.customerId),
          ),
        );
      if (!customer) throw invalid('body.customerId', 'invalid_customer', 'Choose a customer');
      if (customer.status !== 'active') {
        throw invalid('body.customerId', 'customer_archived', 'This customer is archived');
      }
      await validateServiceLocation(tx, tenant, input.customerId, input.serviceLocationId);

      let request: { id: string; number: string; status: RequestStatus } | undefined;
      if (input.requestId) {
        if (!tenant.permissions.has('request.convert')) {
          throw new ApiError(
            403,
            'forbidden',
            'Creating a quote from a request needs the "Convert requests" permission.',
          );
        }
        const [row] = await tx
          .select({
            id: requests.id,
            number: requests.number,
            status: requests.status,
            customerId: requests.customerId,
          })
          .from(requests)
          .where(
            and(
              eq(requests.organizationId, tenant.organizationId),
              eq(requests.id, input.requestId),
            ),
          );
        if (!row || row.customerId !== input.customerId) {
          throw invalid(
            'body.requestId',
            'invalid_request',
            "Choose one of this customer's requests",
          );
        }
        if (!QUOTABLE_REQUEST.includes(row.status)) {
          throw new ApiError(
            409,
            'request_not_open',
            `A ${row.status} request cannot be quoted. Reopen it first.`,
          );
        }
        request = row;
      }

      const [org] = await tx
        .select({
          currency: organizations.defaultCurrency,
          taxRate: organizationSettings.defaultTaxRate,
          today: sql<string>`(now() at time zone ${organizations.timezone})::date::text`,
          expiry: sql<string>`((now() at time zone ${organizations.timezone})::date + ${organizationSettings.quoteValidityDays})::text`,
        })
        .from(organizations)
        .innerJoin(organizationSettings, eq(organizationSettings.organizationId, organizations.id))
        .where(eq(organizations.id, tenant.organizationId));
      const issueDate = org!.today;
      const expiryDate = input.expiryDate ?? org!.expiry;
      if (expiryDate < issueDate) {
        throw invalid('body.expiryDate', 'expiry_before_issue', 'Expiry must be today or later');
      }
      const taxRate = input.taxRate ?? normalizeDecimal(org!.taxRate);
      const digits = currencyMinorDigits(org!.currency);
      const totals = totalsOrThrow(input.lines, taxRate, digits);

      const branchId = await customerBranchId(tx, tenant.organizationId, input.customerId);
      const number = await allocateDocumentNumber(tx, tenant.organizationId, 'quote');
      const { lines, deposit, ...header } = input;
      const [row] = await tx
        .insert(quotes)
        .values({
          ...header,
          ...depositColumns(deposit, digits),
          organizationId: tenant.organizationId,
          branchId,
          number,
          currency: org!.currency,
          issueDate,
          expiryDate,
          taxRate,
          subtotalMinor: totals.subtotalMinor,
          discountMinor: totals.discountMinor,
          taxMinor: totals.taxMinor,
          totalMinor: totals.totalMinor,
          createdByUserId: tenant.userId,
        })
        .returning({ id: quotes.id });
      const quoteId = row!.id;
      await this.replaceLines(tx, tenant, quoteId, input.customerId, lines, totals);
      await this.audit(
        tx,
        tenant,
        'quote.created',
        { type: 'quote', id: quoteId, customerId: input.customerId },
        { number, ...(request ? { requestId: request.id, requestNumber: request.number } : {}) },
      );

      if (request && request.status !== 'quoted') {
        // REQ-003: the quote path. `quoted` is reachable only this way (C-5).
        await tx
          .update(requests)
          .set({
            status: 'quoted',
            statusChangedAt: sql`now()`,
            version: sql`${requests.version} + 1`,
          })
          .where(
            and(eq(requests.organizationId, tenant.organizationId), eq(requests.id, request.id)),
          );
        await this.audit(
          tx,
          tenant,
          'request.status_changed',
          { type: 'request', id: request.id, customerId: input.customerId },
          { number: request.number, from: request.status, to: 'quoted', quoteNumber: number },
        );
      }
      return this.load(tx, tenant, quoteId);
    });
  }

  update(tenant: TenantContext, id: string, input: UpdateQuoteInput): Promise<Quote> {
    return this.tx(tenant, async (tx) => {
      const before = await this.load(tx, tenant, id);
      if (before.status !== 'draft') {
        throw new ApiError(
          409,
          'quote_not_editable',
          'Only draft quotes can be edited. Revise the quote to change it.',
        );
      }
      if (before.version !== input.version) throw conflict();
      const { version, lines, deposit, ...changes } = input;
      if (changes.serviceLocationId && changes.serviceLocationId !== before.serviceLocation.id) {
        await validateServiceLocation(tx, tenant, before.customer.id, changes.serviceLocationId);
      }
      if (changes.expiryDate && changes.expiryDate < before.issueDate) {
        throw invalid(
          'body.expiryDate',
          'expiry_before_issue',
          'Expiry must be on or after the issue date',
        );
      }
      const finalLines: QuoteLineInput[] =
        lines ??
        before.lines.map((l) => ({
          catalogItemId: l.catalogItemId,
          itemType: l.itemType,
          name: l.name,
          description: l.description,
          unit: l.unit,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          taxTreatment: l.taxTreatment,
          optional: l.optional,
        }));
      const totals = totalsOrThrow(
        finalLines,
        changes.taxRate ?? before.taxRate,
        currencyMinorDigits(before.currency),
      );
      const [row] = await tx
        .update(quotes)
        .set({
          ...changes,
          ...(deposit ? depositColumns(deposit, currencyMinorDigits(before.currency)) : {}),
          subtotalMinor: totals.subtotalMinor,
          discountMinor: totals.discountMinor,
          taxMinor: totals.taxMinor,
          totalMinor: totals.totalMinor,
          version: sql`${quotes.version} + 1`,
        })
        .where(
          and(
            eq(quotes.organizationId, tenant.organizationId),
            eq(quotes.id, id),
            eq(quotes.version, version),
          ),
        )
        .returning({ id: quotes.id });
      if (!row) throw conflict();
      if (lines) await this.replaceLines(tx, tenant, id, before.customer.id, lines, totals);
      await this.audit(
        tx,
        tenant,
        'quote.updated',
        { type: 'quote', id, customerId: before.customer.id },
        {
          number: before.number,
          changed: [
            ...Object.keys(changes),
            ...(lines ? ['lines'] : []),
            ...(deposit ? ['deposit'] : []),
          ],
          total: formatTotals(totals, currencyMinorDigits(before.currency)).total,
        },
      );
      return this.load(tx, tenant, id);
    });
  }

  /**
   * QUO-007: the deposit for an approved quote arrived. Recorded by hand: nothing here assumes the
   * money was captured online. At most one per quote; it is applied to the job's invoice when that
   * invoice is issued.
   */
  recordDeposit(tenant: TenantContext, id: string, input: RecordQuoteDepositInput): Promise<Quote> {
    return this.tx(tenant, async (tx) => {
      await tx
        .select({ id: quotes.id })
        .from(quotes)
        .where(and(eq(quotes.organizationId, tenant.organizationId), eq(quotes.id, id)))
        .for('update');
      const quote = await this.load(tx, tenant, id);
      if (quote.depositStatus.state === 'received' || quote.depositStatus.state === 'applied') {
        throw new ApiError(409, 'deposit_already_recorded', 'A deposit is already recorded.');
      }
      if (quote.depositStatus.state !== 'due') {
        throw new ApiError(
          409,
          quote.depositStatus.state === 'not_required'
            ? 'deposit_not_required'
            : 'quote_not_approved',
          quote.depositStatus.state === 'not_required'
            ? 'This quote does not ask for a deposit.'
            : 'Record the deposit once the customer has approved the quote.',
        );
      }
      const digits = currencyMinorDigits(quote.currency);
      if ((input.amount.split('.')[1]?.length ?? 0) > digits) {
        throw invalid(
          'body.amount',
          'invalid_amount',
          digits === 0 ? 'Enter a whole amount' : `Use at most ${digits} decimal places`,
        );
      }
      const amountMinor = toMinor(input.amount, digits);
      const acceptedTotal = quote.responses.find(
        (r) => r.action === 'approved' && r.revision === quote.issuedRevision,
      )?.acceptedTotal;
      if (acceptedTotal && amountMinor > toMinor(acceptedTotal, digits)) {
        throw invalid(
          'body.amount',
          'exceeds_total',
          `The deposit cannot be more than the accepted total of ${acceptedTotal}`,
        );
      }
      const [{ today }] = (
        await tx.execute<{ today: string }>(
          sql`select ${orgToday(tenant.organizationId)}::text as today`,
        )
      ).rows as [{ today: string }];
      if (input.receivedOn > today) {
        throw invalid('body.receivedOn', 'date_in_future', 'The date cannot be in the future');
      }
      await tx.insert(quoteDeposits).values({
        organizationId: tenant.organizationId,
        quoteId: id,
        amountMinor,
        currency: quote.currency,
        method: input.method,
        receivedOn: input.receivedOn,
        reference: input.reference,
        recordedByUserId: tenant.userId,
      });
      await this.audit(
        tx,
        tenant,
        'quote.deposit_recorded',
        { type: 'quote', id, customerId: quote.customer.id },
        {
          number: quote.number,
          amount: fromMinor(amountMinor, digits),
          method: input.method,
          receivedOn: input.receivedOn,
        },
      );
      return this.load(tx, tenant, id);
    });
  }

  /** QUO-007: undo a deposit recorded by mistake; once applied to an invoice it stays. */
  removeDeposit(tenant: TenantContext, id: string): Promise<Quote> {
    return this.tx(tenant, async (tx) => {
      const quote = await this.load(tx, tenant, id);
      if (quote.depositStatus.state === 'applied') {
        throw new ApiError(
          409,
          'deposit_applied',
          `This deposit is a payment on invoice ${quote.depositStatus.appliedTo?.number}; correct it there.`,
        );
      }
      if (quote.depositStatus.state !== 'received') {
        throw new ApiError(409, 'no_deposit', 'No deposit is recorded for this quote.');
      }
      await tx
        .delete(quoteDeposits)
        .where(
          and(
            eq(quoteDeposits.organizationId, tenant.organizationId),
            eq(quoteDeposits.quoteId, id),
            isNull(quoteDeposits.appliedInvoiceId),
          ),
        );
      await this.audit(
        tx,
        tenant,
        'quote.deposit_removed',
        { type: 'quote', id, customerId: quote.customer.id },
        { number: quote.number, amount: quote.depositStatus.received?.amount },
      );
      return this.load(tx, tenant, id);
    });
  }

  void(tenant: TenantContext, id: string, input: VoidQuoteInput): Promise<Quote> {
    return this.tx(tenant, async (tx) => {
      const before = await this.load(tx, tenant, id);
      if (before.version !== input.version) throw conflict();
      if (!checkQuoteAction(before.status, 'void').ok) {
        throw new ApiError(409, 'invalid_transition', `A ${before.status} quote cannot be voided.`);
      }
      await tx
        .update(quotes)
        .set({
          status: 'voided',
          voidReason: input.reason,
          statusChangedAt: sql`now()`,
          version: sql`${quotes.version} + 1`,
        })
        .where(and(eq(quotes.organizationId, tenant.organizationId), eq(quotes.id, id)));
      await revokeQuoteLinks(tx, tenant.organizationId, id);
      await this.audit(
        tx,
        tenant,
        'quote.voided',
        { type: 'quote', id, customerId: before.customer.id },
        { number: before.number, from: before.status, reason: input.reason },
      );
      return this.load(tx, tenant, id);
    });
  }
}

type Row = {
  quote: typeof quotes.$inferSelect;
  customerName: string;
  requestNumber: string | null;
  createdByName: string | null;
  location: { name: string | null; line1: string; city: string };
};

function summary({ quote: q, customerName, requestNumber }: Row): QuoteSummary {
  return {
    id: q.id,
    number: q.number,
    title: q.title,
    status: q.status,
    customer: { id: q.customerId, name: customerName },
    request: q.requestId && requestNumber ? { id: q.requestId, number: requestNumber } : null,
    currency: q.currency,
    total: fromMinor(q.totalMinor, currencyMinorDigits(q.currency)),
    issueDate: q.issueDate,
    expiryDate: q.expiryDate,
    createdAt: q.createdAt.toISOString(),
    statusChangedAt: q.statusChangedAt.toISOString(),
  };
}

/** Turns off every active customer link of a quote. */
export function revokeQuoteLinks(tx: Transaction, organizationId: string, quoteId: string) {
  return tx
    .update(quoteLinks)
    .set({ revokedAt: sql`now()` })
    .where(
      and(
        eq(quoteLinks.organizationId, organizationId),
        eq(quoteLinks.quoteId, quoteId),
        isNull(quoteLinks.revokedAt),
      ),
    )
    .returning({ id: quoteLinks.id });
}

export function presentResponse(r: typeof quoteResponses.$inferSelect, currency: string) {
  return {
    revision: r.revision,
    action: r.action,
    signerName: r.signerName,
    comment: r.comment,
    at: r.createdAt.toISOString(),
    selectedOptions: r.selectedOptions,
    acceptedTotal:
      r.acceptedTotalMinor === null
        ? null
        : fromMinor(r.acceptedTotalMinor, currencyMinorDigits(currency)),
    depositDue:
      r.depositMinor === null ? null : fromMinor(r.depositMinor, currencyMinorDigits(currency)),
  };
}

/** QUO-007: validates a deposit rule and maps it to the quote's columns. */
function depositColumns(rule: DepositRule, digits: number) {
  const problem = depositRuleProblem(rule, digits);
  if (problem === 'invalid_percent') {
    throw invalid(
      'body.deposit.percent',
      problem,
      'Enter a percentage above 0 and up to 100, with at most two decimals',
    );
  }
  if (problem === 'invalid_amount') {
    throw invalid(
      'body.deposit.amount',
      problem,
      digits === 0 ? 'Enter a whole amount above zero' : 'Enter an amount above zero',
    );
  }
  return {
    depositType: rule.type,
    depositPercent: rule.type === 'percent' ? rule.percent : null,
    depositAmountMinor: rule.type === 'fixed' ? toMinor(rule.amount, digits) : null,
  };
}

/** QUO-007: the stored deposit rule in contract form. */
export function depositRuleOf(q: {
  depositType: 'none' | 'percent' | 'fixed';
  depositPercent: string | null;
  depositAmountMinor: bigint | null;
  currency: string;
}): DepositRule {
  if (q.depositType === 'percent') {
    return { type: 'percent', percent: normalizeDecimal(q.depositPercent!) };
  }
  if (q.depositType === 'fixed') {
    return {
      type: 'fixed',
      amount: fromMinor(q.depositAmountMinor!, currencyMinorDigits(q.currency)),
    };
  }
  return { type: 'none' };
}

function detail(
  row: Row,
  lines: (typeof quoteLineItems.$inferSelect)[],
  showCost: boolean,
): Omit<Quote, 'link' | 'responses' | 'depositStatus' | 'internalApproval'> {
  const q = row.quote;
  const digits = currencyMinorDigits(q.currency);
  return {
    ...summary(row),
    serviceLocation: {
      id: q.serviceLocationId,
      label: [row.location.name, row.location.line1, row.location.city].filter(Boolean).join(', '),
    },
    taxRate: normalizeDecimal(q.taxRate),
    message: q.message,
    terms: q.terms,
    internalNotes: q.internalNotes,
    totals: formatTotals(
      {
        lines: [],
        subtotalMinor: q.subtotalMinor,
        discountMinor: q.discountMinor,
        taxableMinor: 0n,
        taxMinor: q.taxMinor,
        totalMinor: q.totalMinor,
      },
      digits,
    ),
    lines: lines.map((l) => ({
      id: l.id,
      position: l.position,
      catalogItemId: l.catalogItemId,
      itemType: l.itemType,
      name: l.name,
      description: l.description,
      unit: l.unit,
      quantity: normalizeDecimal(l.quantity),
      unitPrice: normalizeDecimal(l.unitPrice),
      // CAT-003: cost is visible only to people who manage pricing.
      ...(showCost ? { unitCost: l.unitCost === null ? null : normalizeDecimal(l.unitCost) } : {}),
      taxTreatment: l.taxTreatment,
      optional: l.optional,
      priceBook:
        l.priceBookId && l.priceBookName ? { id: l.priceBookId, name: l.priceBookName } : null,
      lineTotal: fromMinor(l.lineTotalMinor, digits),
    })),
    deposit: depositRuleOf(q),
    issuedRevision: q.issuedRevision,
    firstViewedAt: q.firstViewedAt?.toISOString() ?? null,
    lastViewedAt: q.lastViewedAt?.toISOString() ?? null,
    voidReason: q.voidReason,
    createdBy:
      q.createdByUserId && row.createdByName
        ? { id: q.createdByUserId, name: row.createdByName }
        : null,
    version: q.version,
    updatedAt: q.updatedAt.toISOString(),
  };
}
