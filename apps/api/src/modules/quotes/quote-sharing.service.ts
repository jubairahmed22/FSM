import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type {
  PublicQuote,
  PublicQuoteResponseInput,
  Quote,
  QuoteDocument,
  QuoteRevisionSummary,
  QuoteShared,
  ReviseQuoteInput,
  SendQuoteInput,
  ShareQuoteInput,
} from '@fsm/contracts';
import {
  checkQuoteAction,
  computeTotals,
  depositMinor,
  currencyMinorDigits,
  fromMinor,
  type QuoteAction,
  type QuoteStatus,
} from '@fsm/domain';
import {
  and,
  desc,
  enqueueOutboxEvent,
  queueNotification,
  activeStaff,
  staffWithPermission,
  eq,
  inArray,
  organizations,
  quoteLinks,
  quoteResponses,
  quoteRevisions,
  quotes,
  recordAuditEvent,
  sql,
  withTenant,
  type AuditActor,
  type DatabaseHandle,
  type Transaction,
} from '@fsm/database';
import { ApiError, RequestValidationError } from '../../common/api-error.js';
import { organizationFormatter } from '../../common/display-format.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { APP_CONFIG, type AppConfig } from '../../config.js';
import { DATABASE } from '../../database/database.module.js';
import { RateLimiter } from '../../rate-limit/rate-limiter.js';
import { ObjectStorage, STORAGE } from '../../storage/storage.js';
import { buildQuoteSnapshot, presentQuoteDocument, type QuoteSnapshot } from './quote-document.js';
import { renderQuotePdf } from './quote-pdf.js';
import { presentResponse, QuotesService, revokeQuoteLinks } from './quotes.service.js';

const notFound = () => new ApiError(404, 'quote_not_found', 'Quote not found.');
const linkNotFound = () =>
  new ApiError(
    404,
    'link_not_found',
    'This link is no longer valid. Ask the business for a new one.',
  );
const conflict = () =>
  new ApiError(
    409,
    'edit_conflict',
    'Someone else changed this quote while you were editing. Reload to see their changes.',
  );

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

const CUSTOMER_ACTIONS: Record<PublicQuoteResponseInput['action'], QuoteAction> = {
  approve: 'approve',
  request_changes: 'request_changes',
  decline: 'decline',
};
const RESPONSE_ROW: Record<
  PublicQuoteResponseInput['action'],
  'approved' | 'changes_requested' | 'declined'
> = { approve: 'approved', request_changes: 'changes_requested', decline: 'declined' };
const QUOTE_RESPONSE_WORDS = {
  approved: 'approved',
  changes_requested: 'asked for changes to',
  declined: 'declined',
} as const;

/** Sending, customer links and customer responses (QUO-003/004, rulings C-1 and C-4). */
@Injectable()
export class QuoteSharingService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(QuotesService) private readonly quotes: QuotesService,
    @Inject(STORAGE) private readonly storage: ObjectStorage,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private tx<T>(tenant: TenantContext, fn: (tx: Transaction) => Promise<T>) {
    return withTenant(this.database.db, tenant, fn);
  }

  private audit(
    tx: Transaction,
    organizationId: string,
    actor: AuditActor,
    action: string,
    quote: { id: string; customerId: string; number: string },
    metadata: Record<string, unknown> = {},
  ) {
    return recordAuditEvent(tx, {
      organizationId,
      actor,
      action,
      entityType: 'quote',
      entityId: quote.id,
      request: currentRequestContext(),
      metadata: { customerId: quote.customerId, number: quote.number, ...metadata },
    });
  }

  // ---- Staff ---------------------------------------------------------------------------------

  preview(tenant: TenantContext, id: string): Promise<QuoteDocument> {
    return this.tx(tenant, async (tx) => {
      const quote = await this.quotes.load(tx, tenant, id);
      const snapshot = await buildQuoteSnapshot(tx, tenant.organizationId, quote, null);
      return presentQuoteDocument(snapshot, this.storage);
    });
  }

  send(tenant: TenantContext, id: string, input: SendQuoteInput): Promise<QuoteShared> {
    return this.tx(tenant, async (tx) => {
      const quote = await this.lockAndLoad(tx, tenant, id);
      if (quote.version !== input.version) throw conflict();
      if (!checkQuoteAction(quote.status, 'send').ok) {
        throw new ApiError(409, 'invalid_transition', `A ${quote.status} quote cannot be sent.`);
      }
      if (quote.lines.length === 0) {
        throw new RequestValidationError([
          { path: 'body', code: 'quote_empty', message: 'Add at least one line before sending' },
        ]);
      }
      // PRD 5.2: above the business's approval amount, an approver sends it or signs it off first.
      if (
        quote.internalApproval.required &&
        !quote.internalApproval.approved &&
        !tenant.permissions.has('quote.approve_internal')
      ) {
        throw new ApiError(
          409,
          'approval_required',
          `Quotes of ${quote.internalApproval.threshold} or more need internal approval before they are sent. Ask for approval first.`,
        );
      }
      const [{ expired }] = (
        await tx.execute<{ expired: boolean }>(
          sql`select ${quote.expiryDate}::date < (now() at time zone o.timezone)::date as expired
              from organizations o where o.id = ${tenant.organizationId}`,
        )
      ).rows as [{ expired: boolean }];
      if (expired) {
        throw new ApiError(
          409,
          'expiry_passed',
          'The "valid until" date has passed. Edit the quote before sending it.',
        );
      }
      // C-1: freeze the customer-facing document as the next revision.
      const revision = quote.issuedRevision + 1;
      const snapshot = await buildQuoteSnapshot(tx, tenant.organizationId, quote, revision);
      await tx.insert(quoteRevisions).values({
        organizationId: tenant.organizationId,
        quoteId: id,
        revision,
        snapshot,
        totalMinor: (
          await tx
            .select({ total: quotes.totalMinor })
            .from(quotes)
            .where(and(eq(quotes.organizationId, tenant.organizationId), eq(quotes.id, id)))
        )[0]!.total,
        issuedByUserId: tenant.userId,
      });
      await tx
        .update(quotes)
        .set({
          status: 'sent',
          issuedRevision: revision,
          statusChangedAt: sql`now()`,
          version: sql`${quotes.version} + 1`,
        })
        .where(and(eq(quotes.organizationId, tenant.organizationId), eq(quotes.id, id)));
      const shared = await this.createLink(tx, tenant, quote, input.email);
      await this.audit(tx, tenant.organizationId, user(tenant), 'quote.sent', ids(quote), {
        revision,
        emailed: shared.emailed,
      });
      return { ...shared, quote: await this.quotes.load(tx, tenant, id) };
    });
  }

  /** PRD 5.2: an approver signs off the quote as it stands now. */
  approveInternally(tenant: TenantContext, id: string, version: number): Promise<Quote> {
    return this.tx(tenant, async (tx) => {
      const quote = await this.lockAndLoad(tx, tenant, id);
      if (quote.version !== version) throw conflict();
      if (!checkQuoteAction(quote.status, 'send').ok) {
        throw new ApiError(
          409,
          'invalid_transition',
          `A ${quote.status} quote is not waiting to be sent.`,
        );
      }
      if (quote.internalApproval.approved) return quote;
      await tx
        .update(quotes)
        .set({
          internalApprovedVersion: sql`${quotes.version} + 1`,
          internalApprovedByUserId: tenant.userId,
          internalApprovedAt: sql`now()`,
          version: sql`${quotes.version} + 1`,
        })
        .where(and(eq(quotes.organizationId, tenant.organizationId), eq(quotes.id, id)));
      await this.audit(
        tx,
        tenant.organizationId,
        user(tenant),
        'quote.internally_approved',
        ids(quote),
        { total: quote.totals.total, threshold: quote.internalApproval.threshold },
      );
      return this.quotes.load(tx, tenant, id);
    });
  }

  /** PRD 5.2: asks everyone who can approve quotes, except the person asking, by email. */
  requestInternalApproval(tenant: TenantContext, id: string, version: number): Promise<Quote> {
    return this.tx(tenant, async (tx) => {
      const quote = await this.lockAndLoad(tx, tenant, id);
      if (quote.version !== version) throw conflict();
      if (!quote.internalApproval.required || quote.internalApproval.approved) {
        throw new ApiError(409, 'approval_not_needed', 'This quote does not need approval.');
      }
      if (!checkQuoteAction(quote.status, 'send').ok) {
        throw new ApiError(
          409,
          'invalid_transition',
          `A ${quote.status} quote is not waiting to be sent.`,
        );
      }
      const approvers = (
        await staffWithPermission(tx, tenant.organizationId, 'quote.approve_internal')
      ).filter((s) => s.userId !== tenant.userId);
      if (approvers.length === 0) {
        throw new ApiError(
          409,
          'no_approver',
          'Nobody else can approve quotes yet. Ask an owner to give someone “Approve quotes internally”.',
        );
      }
      // Recording the request does not count as an edit, so the version stays as it is.
      await tx
        .update(quotes)
        .set({ internalApprovalRequestedAt: sql`now()` })
        .where(and(eq(quotes.organizationId, tenant.organizationId), eq(quotes.id, id)));
      const [requester] = await activeStaff(tx, tenant.organizationId, [tenant.userId]);
      const [org] = await tx
        .select({ name: organizations.displayName, locale: organizations.locale })
        .from(organizations)
        .where(eq(organizations.id, tenant.organizationId));
      const total = new Intl.NumberFormat(org!.locale, {
        style: 'currency',
        currency: quote.currency,
      }).format(Number(quote.totals.total));
      const quoteUrl = `${this.config.publicUrl.replace(/\/$/, '')}/app/quotes/${quote.id}`;
      for (const approver of approvers) {
        await queueNotification(tx, {
          organizationId: tenant.organizationId,
          template: 'quote_approval',
          category: 'quote_approvals',
          eventType: 'quote.approval_email_requested',
          aggregateType: 'quote',
          aggregateId: quote.id,
          recipient: { email: approver.email, userId: approver.userId },
          entity: { type: 'quote', id: quote.id },
          inApp: {
            headline: `${requester?.name ?? 'A colleague'} asks you to approve quote ${quote.number} (${total}).`,
            path: `/app/quotes/${quote.id}`,
          },
          payload: {
            organizationDisplayName: org!.name,
            recipientName: approver.name,
            requesterName: requester?.name ?? 'A colleague',
            quoteNumber: quote.number,
            title: quote.title,
            total,
            quoteUrl,
          },
        });
      }
      await this.audit(
        tx,
        tenant.organizationId,
        user(tenant),
        'quote.approval_requested',
        ids(quote),
        { approvers: approvers.length },
      );
      return this.quotes.load(tx, tenant, id);
    });
  }

  share(tenant: TenantContext, id: string, input: ShareQuoteInput): Promise<QuoteShared> {
    return this.tx(tenant, async (tx) => {
      const quote = await this.lockAndLoad(tx, tenant, id);
      if (quote.issuedRevision === 0 || quote.status === 'voided') {
        throw new ApiError(
          409,
          'quote_not_issued',
          quote.status === 'voided'
            ? 'Voided quotes cannot be shared.'
            : 'Send the quote before sharing a link.',
        );
      }
      const shared = await this.createLink(tx, tenant, quote, input.email);
      await this.audit(tx, tenant.organizationId, user(tenant), 'quote.link_shared', ids(quote), {
        emailed: shared.emailed,
      });
      return { ...shared, quote: await this.quotes.load(tx, tenant, id) };
    });
  }

  revokeLink(tenant: TenantContext, id: string): Promise<Quote> {
    return this.tx(tenant, async (tx) => {
      const quote = await this.quotes.load(tx, tenant, id);
      const revoked = await revokeQuoteLinks(tx, tenant.organizationId, id);
      if (revoked.length > 0) {
        await this.audit(tx, tenant.organizationId, user(tenant), 'quote.link_revoked', ids(quote));
      }
      return this.quotes.load(tx, tenant, id);
    });
  }

  revise(tenant: TenantContext, id: string, input: ReviseQuoteInput): Promise<Quote> {
    return this.tx(tenant, async (tx) => {
      const quote = await this.lockAndLoad(tx, tenant, id);
      if (quote.version !== input.version) throw conflict();
      if (!checkQuoteAction(quote.status, 'revise').ok) {
        throw new ApiError(409, 'invalid_transition', `A ${quote.status} quote cannot be revised.`);
      }
      // The working copy still holds the last issued lines; editing it never touches revisions.
      await tx
        .update(quotes)
        .set({ status: 'draft', statusChangedAt: sql`now()`, version: sql`${quotes.version} + 1` })
        .where(and(eq(quotes.organizationId, tenant.organizationId), eq(quotes.id, id)));
      await this.audit(tx, tenant.organizationId, user(tenant), 'quote.revised', ids(quote), {
        from: quote.status,
        issuedRevision: quote.issuedRevision,
      });
      return this.quotes.load(tx, tenant, id);
    });
  }

  listRevisions(tenant: TenantContext, id: string): Promise<{ data: QuoteRevisionSummary[] }> {
    return this.tx(tenant, async (tx) => {
      const quote = await this.quotes.load(tx, tenant, id);
      const rows = await tx
        .select({
          revision: quoteRevisions.revision,
          issuedAt: quoteRevisions.issuedAt,
          snapshot: quoteRevisions.snapshot,
          issuedByUserId: quoteRevisions.issuedByUserId,
          issuedByName: sql<
            string | null
          >`(select u.name from users u where u.id = "quote_revisions"."issued_by_user_id")`,
        })
        .from(quoteRevisions)
        .where(
          and(
            eq(quoteRevisions.organizationId, tenant.organizationId),
            eq(quoteRevisions.quoteId, quote.id),
          ),
        )
        .orderBy(desc(quoteRevisions.revision));
      return {
        data: rows.map((r) => ({
          revision: r.revision,
          issuedAt: r.issuedAt.toISOString(),
          issuedBy:
            r.issuedByUserId && r.issuedByName
              ? { id: r.issuedByUserId, name: r.issuedByName }
              : null,
          total: (r.snapshot as QuoteSnapshot).totals.total,
        })),
      };
    });
  }

  getRevision(tenant: TenantContext, id: string, revision: number): Promise<QuoteDocument> {
    return this.tx(tenant, async (tx) => {
      const [row] = await tx
        .select({ snapshot: quoteRevisions.snapshot })
        .from(quoteRevisions)
        .where(
          and(
            eq(quoteRevisions.organizationId, tenant.organizationId),
            eq(quoteRevisions.quoteId, id),
            eq(quoteRevisions.revision, revision),
          ),
        );
      if (!row) throw new ApiError(404, 'revision_not_found', 'Revision not found.');
      return presentQuoteDocument(row.snapshot as QuoteSnapshot, this.storage);
    });
  }

  // ---- PDF (QUO-003) -------------------------------------------------------------------------

  private async pdf(snapshot: QuoteSnapshot): Promise<{ filename: string; body: Buffer }> {
    const document = await presentQuoteDocument(snapshot, this.storage);
    let logo: Buffer | null = null;
    const key = snapshot.business.logoKey;
    if (key) {
      const head = await this.storage.head(key);
      // PDFs embed PNG and JPEG; other logo formats are left out.
      if (head && ['image/png', 'image/jpeg'].includes(head.contentType ?? '')) {
        logo = Buffer.from(await this.storage.readPrefix(key, head.size));
      }
    }
    const suffix = document.revision ? `-r${document.revision}` : '-preview';
    return {
      filename: `${document.number.replace(/[^\w-]/g, '')}${suffix}.pdf`,
      body: await renderQuotePdf(document, logo),
    };
  }

  previewPdf(tenant: TenantContext, id: string) {
    return this.tx(tenant, async (tx) => {
      const quote = await this.quotes.load(tx, tenant, id);
      return this.pdf(await buildQuoteSnapshot(tx, tenant.organizationId, quote, null));
    });
  }

  revisionPdf(tenant: TenantContext, id: string, revision: number) {
    return this.tx(tenant, async (tx) => {
      const [row] = await tx
        .select({ snapshot: quoteRevisions.snapshot })
        .from(quoteRevisions)
        .where(
          and(
            eq(quoteRevisions.organizationId, tenant.organizationId),
            eq(quoteRevisions.quoteId, id),
            eq(quoteRevisions.revision, revision),
          ),
        );
      if (!row) throw new ApiError(404, 'revision_not_found', 'Revision not found.');
      return this.pdf(row.snapshot as QuoteSnapshot);
    });
  }

  async publicPdf(token: string) {
    const link = await this.resolveLink(token);
    return withTenant(this.database.db, { organizationId: link.organizationId }, async (tx) => {
      const [quote] = await tx
        .select({ status: quotes.status, issuedRevision: quotes.issuedRevision })
        .from(quotes)
        .where(and(eq(quotes.organizationId, link.organizationId), eq(quotes.id, link.quoteId)));
      if (!quote || quote.status === 'voided' || quote.issuedRevision === 0) throw linkNotFound();
      const [row] = await tx
        .select({ snapshot: quoteRevisions.snapshot })
        .from(quoteRevisions)
        .where(
          and(
            eq(quoteRevisions.organizationId, link.organizationId),
            eq(quoteRevisions.quoteId, link.quoteId),
            eq(quoteRevisions.revision, quote.issuedRevision),
          ),
        );
      return this.pdf(row!.snapshot as QuoteSnapshot);
    });
  }

  private async lockAndLoad(tx: Transaction, tenant: TenantContext, id: string) {
    const [locked] = await tx
      .select({ id: quotes.id })
      .from(quotes)
      .where(and(eq(quotes.organizationId, tenant.organizationId), eq(quotes.id, id)))
      .for('update');
    if (!locked) throw notFound();
    return this.quotes.load(tx, tenant, id);
  }

  /** Replaces the customer link and, if asked, queues the email (QUO-003). */
  private async createLink(
    tx: Transaction,
    tenant: TenantContext,
    quote: Quote,
    email: string | null,
  ): Promise<{ customerUrl: string; emailed: boolean }> {
    await revokeQuoteLinks(tx, tenant.organizationId, quote.id);
    const token = randomBytes(32).toString('base64url');
    const [link] = await tx
      .insert(quoteLinks)
      .values({
        organizationId: tenant.organizationId,
        quoteId: quote.id,
        tokenHash: hashToken(token),
        createdByUserId: tenant.userId,
      })
      .returning({ id: quoteLinks.id });
    // The fragment never reaches servers or Referer headers, keeping the token out of logs.
    const customerUrl = `${this.config.publicUrl.replace(/\/$/, '')}/portal/quote#${token}`;
    if (email) {
      const [org] = await tx
        .select({ name: organizations.displayName, locale: organizations.locale })
        .from(organizations)
        .where(eq(organizations.id, tenant.organizationId));
      const money = new Intl.NumberFormat(org!.locale, {
        style: 'currency',
        currency: quote.currency,
      }).format(quote.totals.total as unknown as number);
      // The link is the only copy of the raw token; the worker hands it to the mail transport.
      await queueNotification(tx, {
        organizationId: tenant.organizationId,
        template: 'quote',
        eventType: 'quote.email_requested',
        aggregateType: 'quote',
        aggregateId: quote.id,
        recipient: { email, customerId: quote.customer.id },
        entity: { type: 'quote', id: quote.id },
        payload: {
          organizationDisplayName: org!.name,
          quoteNumber: quote.number,
          title: quote.title,
          total: money,
          expiryDate: (await organizationFormatter(tx, tenant.organizationId)).day(
            quote.expiryDate,
            'long',
          ),
          viewUrl: customerUrl,
          linkId: link!.id,
        },
      });
    }
    return { customerUrl, emailed: Boolean(email) };
  }

  // ---- Customer ------------------------------------------------------------------------------

  private async resolveLink(token: string) {
    const result = await this.database.db.execute<{
      organization_id: string;
      quote_id: string;
      link_id: string;
    }>(sql`select * from quote_link_lookup(${hashToken(token)})`);
    const row = result.rows[0];
    if (!row) throw linkNotFound();
    return { organizationId: row.organization_id, quoteId: row.quote_id, linkId: row.link_id };
  }

  private async publicState(
    tx: Transaction,
    organizationId: string,
    quoteId: string,
  ): Promise<PublicQuote> {
    const [quote] = await tx
      .select({
        status: quotes.status,
        issuedRevision: quotes.issuedRevision,
        currency: quotes.currency,
      })
      .from(quotes)
      .where(and(eq(quotes.organizationId, organizationId), eq(quotes.id, quoteId)));
    if (!quote || quote.status === 'voided' || quote.issuedRevision === 0) throw linkNotFound();
    const [revision] = await tx
      .select({ snapshot: quoteRevisions.snapshot })
      .from(quoteRevisions)
      .where(
        and(
          eq(quoteRevisions.organizationId, organizationId),
          eq(quoteRevisions.quoteId, quoteId),
          eq(quoteRevisions.revision, quote.issuedRevision),
        ),
      );
    const [response] = await tx
      .select()
      .from(quoteResponses)
      .where(
        and(eq(quoteResponses.organizationId, organizationId), eq(quoteResponses.quoteId, quoteId)),
      )
      .orderBy(desc(quoteResponses.id))
      .limit(1);
    const status = quote.status as QuoteStatus;
    return {
      document: await presentQuoteDocument(revision!.snapshot as QuoteSnapshot, this.storage),
      status:
        status === 'draft' ? 'being_revised' : (status as Exclude<QuoteStatus, 'draft' | 'voided'>),
      allowedResponses: (['approve', 'request_changes', 'decline'] as const).filter(
        (a) => checkQuoteAction(status, CUSTOMER_ACTIONS[a]).ok,
      ),
      response: response ? presentResponse(response, quote.currency) : null,
    };
  }

  async publicView(token: string): Promise<PublicQuote> {
    const link = await this.resolveLink(token);
    return withTenant(this.database.db, { organizationId: link.organizationId }, async (tx) => {
      await expireQuoteIfDue(tx, link.organizationId, link.quoteId);
      const state = await this.publicState(tx, link.organizationId, link.quoteId);
      await tx
        .update(quoteLinks)
        .set({ lastUsedAt: sql`now()` })
        .where(eq(quoteLinks.id, link.linkId));
      // C-4: viewing is engagement, never a status change.
      const [first] = await tx
        .update(quotes)
        .set({
          firstViewedAt: sql`coalesce(${quotes.firstViewedAt}, now())`,
          lastViewedAt: sql`now()`,
        })
        .where(and(eq(quotes.organizationId, link.organizationId), eq(quotes.id, link.quoteId)))
        .returning({
          id: quotes.id,
          customerId: quotes.customerId,
          number: quotes.number,
          firstViewedAt: quotes.firstViewedAt,
          lastViewedAt: quotes.lastViewedAt,
        });
      if (first && first.firstViewedAt?.getTime() === first.lastViewedAt?.getTime()) {
        await this.audit(tx, link.organizationId, { type: 'customer' }, 'quote.viewed', first, {
          revision: state.document.revision,
        });
      }
      return state;
    });
  }

  /**
   * QUO-006: the approved total is the issued revision with the optional lines the customer
   * chose. Each choice must be an optional line of that revision; computed with the same
   * function as every other total, from the frozen snapshot.
   */
  private async acceptedTotal(
    tx: Transaction,
    organizationId: string,
    quote: { id: string; issuedRevision: number; currency: string },
    chosen: readonly number[],
  ) {
    const [revision] = await tx
      .select({ snapshot: quoteRevisions.snapshot })
      .from(quoteRevisions)
      .where(
        and(
          eq(quoteRevisions.organizationId, organizationId),
          eq(quoteRevisions.quoteId, quote.id),
          eq(quoteRevisions.revision, quote.issuedRevision),
        ),
      );
    const snapshot = revision!.snapshot as QuoteSnapshot;
    const selected = new Set(chosen);
    const bad = chosen.find((i) => !snapshot.lines[i]?.optional);
    if (bad !== undefined || selected.size !== chosen.length) {
      throw new RequestValidationError([
        {
          path: 'body.selectedOptions',
          code: 'invalid_option',
          message: 'Choose only optional items of this quote, each once',
        },
      ]);
    }
    const result = computeTotals(
      snapshot.lines.map((l, i) => ({ ...l, included: selected.has(i) })),
      snapshot.taxRate,
      currencyMinorDigits(quote.currency),
    );
    if (!result.ok) throw new ApiError(409, 'quote_not_open', 'This quote cannot be approved.');
    const digits = currencyMinorDigits(quote.currency);
    return {
      selectedOptions: [...selected].sort((a, b) => a - b),
      totalMinor: result.totals.totalMinor,
      // QUO-007: the revision's own rule on what the customer accepted.
      depositMinor: depositMinor(
        snapshot.deposit ?? { type: 'none' },
        result.totals.totalMinor,
        digits,
      ),
    };
  }

  async publicRespond(input: PublicQuoteResponseInput): Promise<PublicQuote> {
    const link = await this.resolveLink(input.token);
    const context = currentRequestContext();
    const limited = await this.limiter.hit(
      `quote-response:${link.linkId}:${context?.ipAddress ?? 'unknown'}`,
      this.config.publicFormRateLimit,
      600,
    );
    if (!limited.allowed) {
      throw new ApiError(429, 'rate_limited', 'Too many attempts. Try again later.', {
        retryAfterSeconds: limited.retryAfter,
      });
    }
    return withTenant(this.database.db, { organizationId: link.organizationId }, async (tx) => {
      await expireQuoteIfDue(tx, link.organizationId, link.quoteId);
      const [quote] = await tx
        .select()
        .from(quotes)
        .where(and(eq(quotes.organizationId, link.organizationId), eq(quotes.id, link.quoteId)))
        .for('update');
      if (!quote || quote.status === 'voided') throw linkNotFound();
      // QUO-004: an answer applies to exactly the revision on the customer's screen.
      if (quote.status === 'draft' || quote.issuedRevision !== input.revision) {
        throw new ApiError(
          409,
          'revision_superseded',
          'This quote has been updated since you opened it. Reload to see the latest version.',
        );
      }
      const check = checkQuoteAction(quote.status, CUSTOMER_ACTIONS[input.action]);
      if (!check.ok) {
        throw new ApiError(
          409,
          'quote_not_open',
          quote.status === 'expired'
            ? 'This quote has expired. Ask the business for an updated quote.'
            : 'This quote can no longer be answered.',
        );
      }
      const accepted =
        input.action === 'approve'
          ? await this.acceptedTotal(tx, link.organizationId, quote, input.selectedOptions)
          : null;
      await tx.insert(quoteResponses).values({
        organizationId: link.organizationId,
        quoteId: quote.id,
        revision: input.revision,
        linkId: link.linkId,
        action: RESPONSE_ROW[input.action],
        signerName: input.name,
        comment: input.comment,
        selectedOptions: accepted?.selectedOptions ?? [],
        acceptedTotalMinor: accepted?.totalMinor ?? null,
        depositMinor: accepted?.depositMinor ?? null,
        ipAddress: context?.ipAddress ?? null,
        userAgent: context?.userAgent ?? null,
      });
      await tx
        .update(quotes)
        .set({ status: check.to, statusChangedAt: sql`now()`, version: sql`${quotes.version} + 1` })
        .where(and(eq(quotes.organizationId, link.organizationId), eq(quotes.id, quote.id)));
      await this.audit(
        tx,
        link.organizationId,
        { type: 'customer' },
        `quote.${RESPONSE_ROW[input.action]}`,
        quote,
        {
          revision: input.revision,
          signerName: input.name,
          ...(accepted
            ? {
                selectedOptions: accepted.selectedOptions,
                acceptedTotal: fromMinor(accepted.totalMinor, currencyMinorDigits(quote.currency)),
                ...(accepted.depositMinor !== null
                  ? {
                      depositDue: fromMinor(
                        accepted.depositMinor,
                        currencyMinorDigits(quote.currency),
                      ),
                    }
                  : {}),
              }
            : {}),
        },
      );
      await enqueueOutboxEvent(tx, {
        organizationId: link.organizationId,
        eventType: 'quote.customer_responded',
        aggregateType: 'quote',
        aggregateId: quote.id,
        payload: { revision: input.revision, action: RESPONSE_ROW[input.action] },
      });
      // NOT-001: tell whoever wrote the quote that the customer answered.
      const [creator] = await activeStaff(tx, link.organizationId, [quote.createdByUserId]);
      if (creator) {
        const [org] = await tx
          .select({ name: organizations.displayName })
          .from(organizations)
          .where(eq(organizations.id, link.organizationId));
        await queueNotification(tx, {
          organizationId: link.organizationId,
          template: 'quote_response',
          category: 'quote_responses',
          eventType: 'quote.response_email_requested',
          aggregateType: 'quote',
          aggregateId: quote.id,
          recipient: { email: creator.email, userId: creator.userId },
          entity: { type: 'quote', id: quote.id },
          inApp: {
            headline: `${input.name} ${QUOTE_RESPONSE_WORDS[RESPONSE_ROW[input.action]]} quote ${quote.number}.`,
            path: `/app/quotes/${quote.id}`,
          },
          payload: {
            organizationDisplayName: org!.name,
            recipientName: creator.name,
            quoteNumber: quote.number,
            title: quote.title,
            action: RESPONSE_ROW[input.action],
            signerName: input.name,
            comment: input.comment ?? null,
            quoteUrl: `${this.config.publicUrl.replace(/\/$/, '')}/app/quotes/${quote.id}`,
          },
        });
      }
      return this.publicState(tx, link.organizationId, quote.id);
    });
  }
}

const user = (tenant: TenantContext): AuditActor => ({ type: 'user', userId: tenant.userId });
const ids = (q: Quote) => ({ id: q.id, customerId: q.customer.id, number: q.number });

/**
 * Marks a sent quote expired once its validity date has passed in the organization's own time
 * zone (PRD 7.2). Called when a customer opens the quote and by the daily sweep, so the office
 * list is right even when nobody opens it. Returns whether it changed anything.
 */
export async function expireQuoteIfDue(
  tx: Transaction,
  organizationId: string,
  quoteId: string,
): Promise<boolean> {
  const [expired] = await tx
    .update(quotes)
    .set({ status: 'expired', statusChangedAt: sql`now()`, version: sql`${quotes.version} + 1` })
    .where(
      and(
        eq(quotes.organizationId, organizationId),
        eq(quotes.id, quoteId),
        inArray(quotes.status, ['sent', 'changes_requested']),
        sql`${quotes.expiryDate} < (now() at time zone (select timezone from organizations where id = ${organizationId}))::date`,
      ),
    )
    .returning({ id: quotes.id, customerId: quotes.customerId, number: quotes.number });
  if (!expired) return false;
  await recordAuditEvent(tx, {
    organizationId,
    actor: { type: 'system' },
    action: 'quote.expired',
    entityType: 'quote',
    entityId: expired.id,
    request: currentRequestContext(),
    metadata: { customerId: expired.customerId, number: expired.number },
  });
  return true;
}
