import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { PortalInfo, PortalOverview, PortalSession } from '@fsm/contracts';
import {
  and,
  customerContacts,
  customers,
  desc,
  eq,
  invoices,
  jobs,
  jobVisits,
  organizations,
  organizationSettings,
  portalSessions,
  portalSignInTokens,
  queueNotification,
  recordAuditEvent,
  serviceLocations,
  sql,
  withTenant,
  type DatabaseHandle,
  type Transaction,
} from '@fsm/database';
import { balanceMinor, currencyMinorDigits, fromMinor, owedMinor } from '@fsm/domain';
import { ApiError } from '../../common/api-error.js';
import { currentRequestContext } from '../../common/request-context.js';
import { APP_CONFIG, type AppConfig } from '../../config.js';
import { DATABASE } from '../../database/database.module.js';
import { RateLimiter } from '../../rate-limit/rate-limiter.js';
import { ObjectStorage, STORAGE } from '../../storage/storage.js';

const LINK_MINUTES = 20;
const SESSION_DAYS = 7;
/** Customers one address may sign in to with a single email. */
const MAX_CUSTOMERS_PER_EMAIL = 5;
const HISTORY_LIMIT = 50;

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');

const notAvailable = () =>
  new ApiError(404, 'portal_not_available', 'This customer portal is not available.');
const linkInvalid = () =>
  new ApiError(
    404,
    'link_not_found',
    'This sign-in link has expired or was already used. Ask for a new one.',
  );
const sessionEnded = () =>
  new ApiError(401, 'portal_session_ended', 'Your session has ended. Sign in again.');

/** Where a location is, in words the customer recognises. */
function labelOf(l: { name: string | null; line1: string; city: string }) {
  return [l.name, l.line1, l.city].filter(Boolean).join(', ');
}

/**
 * CUS-005: the customer portal. Customers sign in with a single-use link emailed to an address
 * on their record, which is how identity is verified; asking again for a link is the account
 * recovery. A session belongs to one customer and shows only that customer's records, and each
 * use checks again that the address is still on the record.
 */
@Injectable()
export class PortalService {
  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(STORAGE) private readonly storage: ObjectStorage,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  private async limit(key: string, limit: number, windowSeconds: number) {
    const result = await this.limiter.hit(key, limit, windowSeconds);
    if (!result.allowed) {
      throw new ApiError(429, 'rate_limited', 'Too many attempts. Try again later.', {
        retryAfterSeconds: result.retryAfter,
      });
    }
  }

  private async organizationFor(slug: string): Promise<string> {
    const result = await this.database.db.execute<{ id: string | null }>(
      sql`select portal_organization(${slug}) as id`,
    );
    const id = result.rows[0]?.id;
    if (!id) throw notAvailable();
    return id;
  }

  private async business(tx: Transaction, organizationId: string) {
    const [org] = await tx
      .select({
        name: organizations.displayName,
        slug: organizations.slug,
        locale: organizations.locale,
        timezone: organizations.timezone,
        dateFormat: organizationSettings.dateFormat,
        timeFormat: organizationSettings.timeFormat,
        logoKey: organizationSettings.logoKey,
        email: organizationSettings.contactEmail,
        phone: organizationSettings.contactPhone,
        enabled: organizationSettings.customerPortal,
      })
      .from(organizations)
      .innerJoin(organizationSettings, eq(organizationSettings.organizationId, organizations.id))
      .where(eq(organizations.id, organizationId));
    return {
      ...org!,
      logoUrl: org!.logoKey ? await this.storage.presignDownload(org!.logoKey) : null,
    };
  }

  async info(slug: string): Promise<PortalInfo> {
    const organizationId = await this.organizationFor(slug);
    return withTenant(this.database.db, { organizationId }, async (tx) => {
      const org = await this.business(tx, organizationId);
      return { organizationName: org.name, logoUrl: org.logoUrl };
    });
  }

  /**
   * Emails a link for each active customer whose record holds the address (as the customer's
   * email or a contact's). Unknown addresses get the same answer and nothing is sent, so the
   * form cannot be used to find out who is a customer.
   */
  async requestSignIn(slug: string, email: string): Promise<{ sent: true }> {
    const ip = currentRequestContext()?.ipAddress ?? 'unknown';
    await this.limit(`portal-sign-in:${slug}:${ip}`, this.config.publicFormRateLimit, 600);
    const organizationId = await this.organizationFor(slug);
    await this.limit(`portal-sign-in-email:${organizationId}:${email}`, 5, 3600);

    await withTenant(this.database.db, { organizationId }, async (tx) => {
      const matches = await tx
        .selectDistinct({ id: customers.id, name: customers.displayName })
        .from(customers)
        .leftJoin(
          customerContacts,
          and(
            eq(customerContacts.organizationId, customers.organizationId),
            eq(customerContacts.customerId, customers.id),
          ),
        )
        .where(
          and(
            eq(customers.organizationId, organizationId),
            eq(customers.status, 'active'),
            sql`(${customers.email} = ${email} or ${customerContacts.email} = ${email})`,
          ),
        )
        .orderBy(customers.displayName)
        .limit(MAX_CUSTOMERS_PER_EMAIL);
      if (matches.length === 0) return;

      const org = await this.business(tx, organizationId);
      const expiresAt = new Date(Date.now() + LINK_MINUTES * 60_000);
      const links: { customerName: string; url: string }[] = [];
      let firstId: string | null = null;
      for (const customer of matches) {
        const token = newToken();
        const [row] = await tx
          .insert(portalSignInTokens)
          .values({
            organizationId,
            customerId: customer.id,
            email,
            tokenHash: hashToken(token),
            expiresAt,
          })
          .returning({ id: portalSignInTokens.id });
        firstId ??= row!.id;
        links.push({
          customerName: customer.name,
          url: `${this.config.publicUrl}/portal/account/${org.slug}/verify?${new URLSearchParams({ token })}`,
        });
      }
      // A security message the person asked for, so service-email opt-outs do not apply.
      await queueNotification(tx, {
        organizationId,
        template: 'portal_sign_in',
        eventType: 'portal.sign_in_requested',
        aggregateType: 'portal_sign_in',
        aggregateId: firstId!,
        recipient: { email, customerId: matches[0]!.id },
        entity: { type: 'customer', id: matches[0]!.id },
        payload: { organizationDisplayName: org.name, links, expiresMinutes: LINK_MINUTES },
      });
    });
    return { sent: true };
  }

  /** Uses up a sign-in link and starts a session for its customer. */
  async verify(token: string): Promise<PortalSession> {
    // A sign-in endpoint like the staff ones, so it shares their switch (off in tests).
    if (this.config.authRateLimitEnabled) {
      const ip = currentRequestContext()?.ipAddress ?? 'unknown';
      await this.limit(`portal-verify:${ip}`, 30, 600);
    }
    const tokenHash = hashToken(token);
    const result = await this.database.db.execute<{ id: string | null }>(
      sql`select portal_sign_in_lookup(${tokenHash}) as id`,
    );
    const organizationId = result.rows[0]?.id;
    if (!organizationId) throw linkInvalid();

    return withTenant(this.database.db, { organizationId }, async (tx) => {
      // Marking it used in the same statement that checks it makes the link single-use even
      // when two requests race.
      const [used] = await tx
        .update(portalSignInTokens)
        .set({ usedAt: sql`now()` })
        .where(
          and(
            eq(portalSignInTokens.tokenHash, tokenHash),
            sql`${portalSignInTokens.usedAt} is null`,
            sql`${portalSignInTokens.expiresAt} > now()`,
          ),
        )
        .returning({
          customerId: portalSignInTokens.customerId,
          email: portalSignInTokens.email,
        });
      if (!used || !(await this.stillLinked(tx, organizationId, used.customerId, used.email))) {
        throw linkInvalid();
      }
      const session = newToken();
      const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60_000);
      const [row] = await tx
        .insert(portalSessions)
        .values({
          organizationId,
          customerId: used.customerId,
          email: used.email,
          tokenHash: hashToken(session),
          expiresAt,
        })
        .returning({ id: portalSessions.id });
      await recordAuditEvent(tx, {
        organizationId,
        actor: { type: 'customer' },
        action: 'portal.signed_in',
        entityType: 'customer',
        entityId: used.customerId,
        request: currentRequestContext(),
        metadata: { email: used.email, sessionId: row!.id },
      });
      const org = await this.business(tx, organizationId);
      return { session, expiresAt: expiresAt.toISOString(), organizationSlug: org.slug };
    });
  }

  /** The address is still the customer's own or a contact's, and the customer is active. */
  private async stillLinked(
    tx: Transaction,
    organizationId: string,
    customerId: string,
    email: string,
  ) {
    const [row] = await tx
      .select({ id: customers.id })
      .from(customers)
      .where(
        and(
          eq(customers.organizationId, organizationId),
          eq(customers.id, customerId),
          eq(customers.status, 'active'),
          sql`(${customers.email} = ${email} or exists (
            select 1 from ${customerContacts}
             where ${customerContacts.organizationId} = ${organizationId}
               and ${customerContacts.customerId} = ${customerId}
               and ${customerContacts.email} = ${email}))`,
        ),
      );
    return Boolean(row);
  }

  /** A live session, or 401; a session whose address left the record is ended for good. */
  private async withSession<T>(
    session: string,
    fn: (
      tx: Transaction,
      s: { organizationId: string; customerId: string; email: string },
    ) => Promise<T>,
  ): Promise<T> {
    const tokenHash = hashToken(session);
    const result = await this.database.db.execute<{ id: string | null }>(
      sql`select portal_session_lookup(${tokenHash}) as id`,
    );
    const organizationId = result.rows[0]?.id;
    if (!organizationId) throw sessionEnded();
    const outcome = await withTenant(this.database.db, { organizationId }, async (tx) => {
      const [row] = await tx
        .update(portalSessions)
        .set({ lastSeenAt: sql`now()` })
        .where(
          and(
            eq(portalSessions.tokenHash, tokenHash),
            sql`${portalSessions.revokedAt} is null`,
            sql`${portalSessions.expiresAt} > now()`,
          ),
        )
        .returning({ customerId: portalSessions.customerId, email: portalSessions.email });
      if (!row) return { ended: true as const };
      if (!(await this.stillLinked(tx, organizationId, row.customerId, row.email))) {
        await tx
          .update(portalSessions)
          .set({ revokedAt: sql`now()` })
          .where(eq(portalSessions.tokenHash, tokenHash));
        return { ended: true as const };
      }
      return { ended: false as const, value: await fn(tx, { organizationId, ...row }) };
    });
    if (outcome.ended) throw sessionEnded();
    return outcome.value;
  }

  overview(session: string): Promise<PortalOverview> {
    return this.withSession(session, async (tx, s) => {
      const org = await this.business(tx, s.organizationId);
      const [customer] = await tx
        .select({ name: customers.displayName })
        .from(customers)
        .where(and(eq(customers.organizationId, s.organizationId), eq(customers.id, s.customerId)));
      const ownVisits = and(
        eq(jobVisits.organizationId, s.organizationId),
        eq(jobs.customerId, s.customerId),
      );
      const visitFields = {
        id: jobVisits.id,
        status: jobVisits.status,
        startAt: jobVisits.startAt,
        endAt: jobVisits.endAt,
        timezone: jobVisits.timezone,
        statusChangedAt: jobVisits.statusChangedAt,
        number: jobs.number,
        title: jobs.title,
        location: {
          name: serviceLocations.name,
          line1: serviceLocations.line1,
          city: serviceLocations.city,
        },
      };
      const joined = () =>
        tx
          .select(visitFields)
          .from(jobVisits)
          .innerJoin(
            jobs,
            and(eq(jobs.organizationId, jobVisits.organizationId), eq(jobs.id, jobVisits.jobId)),
          )
          .innerJoin(
            serviceLocations,
            and(
              eq(serviceLocations.organizationId, jobs.organizationId),
              eq(serviceLocations.id, jobs.serviceLocationId),
            ),
          );
      const upcoming = await joined()
        .where(
          and(
            ownVisits,
            sql`${jobVisits.status} not in ('unscheduled', 'completed', 'cancelled', 'missed')`,
            sql`${jobVisits.startAt} is not null and ${jobVisits.endAt} >= now()`,
          ),
        )
        .orderBy(jobVisits.startAt)
        .limit(HISTORY_LIMIT);
      const completed = await joined()
        .where(and(ownVisits, eq(jobVisits.status, 'completed')))
        .orderBy(desc(jobVisits.statusChangedAt))
        .limit(HISTORY_LIMIT);
      const issued = await tx
        .select({
          number: invoices.number,
          title: invoices.title,
          issueDate: invoices.issueDate,
          dueDate: invoices.dueDate,
          currency: invoices.currency,
          totalMinor: invoices.totalMinor,
          paidMinor: invoices.paidMinor,
          creditedMinor: invoices.creditedMinor,
        })
        .from(invoices)
        .where(
          and(
            eq(invoices.organizationId, s.organizationId),
            eq(invoices.customerId, s.customerId),
            eq(invoices.lifecycle, 'issued'),
          ),
        )
        .orderBy(desc(invoices.issueDate), desc(invoices.number))
        .limit(HISTORY_LIMIT);

      return {
        organization: {
          name: org.name,
          logoUrl: org.logoUrl,
          email: org.email ?? null,
          phone: org.phone ?? null,
          locale: org.locale,
          timezone: org.timezone,
          dateFormat: org.dateFormat,
          timeFormat: org.timeFormat,
        },
        customer: { name: customer!.name },
        signedInAs: s.email,
        upcoming: upcoming.map((v) => ({
          id: v.id,
          status: v.status,
          startAt: v.startAt!.toISOString(),
          endAt: v.endAt!.toISOString(),
          timezone: v.timezone,
          job: { number: v.number, title: v.title },
          location: { label: labelOf(v.location) },
        })),
        history: completed.map((v) => ({
          id: v.id,
          completedAt: v.statusChangedAt.toISOString(),
          timezone: v.timezone,
          job: { number: v.number, title: v.title },
          location: { label: labelOf(v.location) },
        })),
        invoices: issued.map((i) => {
          const digits = currencyMinorDigits(i.currency);
          return {
            number: i.number,
            title: i.title,
            issuedOn: i.issueDate!,
            dueDate: i.dueDate,
            currency: i.currency,
            total: fromMinor(i.totalMinor, digits),
            balance: fromMinor(
              balanceMinor(owedMinor(i.totalMinor, i.creditedMinor), i.paidMinor),
              digits,
            ),
          };
        }),
      };
    });
  }

  async signOut(session: string): Promise<null> {
    const tokenHash = hashToken(session);
    const result = await this.database.db.execute<{ id: string | null }>(
      sql`select portal_session_lookup(${tokenHash}) as id`,
    );
    const organizationId = result.rows[0]?.id;
    if (!organizationId) return null;
    await withTenant(this.database.db, { organizationId }, (tx) =>
      tx
        .update(portalSessions)
        .set({ revokedAt: sql`now()` })
        .where(eq(portalSessions.tokenHash, tokenHash)),
    );
    return null;
  }
}
