import { Inject, Injectable, Logger } from '@nestjs/common';
import type { PaymentAccount } from '@fsm/contracts';
import {
  and,
  eq,
  organizations,
  paymentAccounts,
  recordAuditEvent,
  users,
  withTenant,
  type DatabaseHandle,
  type Transaction,
} from '@fsm/database';
import { ApiError } from '../../common/api-error.js';
import type { TenantContext } from '../../common/request-auth.js';
import { currentRequestContext } from '../../common/request-context.js';
import { APP_CONFIG, type AppConfig } from '../../config.js';
import { DATABASE } from '../../database/database.module.js';
import {
  PAYMENT_PROVIDER,
  type PaymentProviderAdapter,
  type ProviderAccounts,
  ProviderUnavailableError,
} from './payment-provider.js';

type AccountRow = typeof paymentAccounts.$inferSelect;

/** A ready account is asked again at most this often before a customer is sent to pay. */
const RECHECK_READY_MS = 10 * 60 * 1000;

/**
 * D-4: each business is paid into its own Stripe account (Connect). The office connects it
 * through Stripe's hosted onboarding; the app stores Stripe's account id and Stripe's answer to
 * "can this account take card payments?", and asks again before payments when it is stale.
 */
@Injectable()
export class PaymentAccountsService {
  private readonly logger = new Logger(PaymentAccountsService.name);

  constructor(
    @Inject(DATABASE) private readonly database: DatabaseHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProviderAdapter | null,
  ) {}

  get(tenant: TenantContext): Promise<PaymentAccount> {
    return withTenant(this.database.db, tenant, async (tx) =>
      this.present(await this.row(tx, tenant.organizationId)),
    );
  }

  /** Creates the Stripe account on first use, then returns a fresh onboarding link. */
  async onboarding(tenant: TenantContext): Promise<{ url: string }> {
    const accounts = this.requireAccounts();
    const external = await withTenant(this.database.db, tenant, async (tx) => {
      const org = tenant.organizationId;
      // Serialises two clicks so a business never ends up with two Stripe accounts.
      const [business] = await tx
        .select({ name: organizations.displayName, country: organizations.countryCode })
        .from(organizations)
        .where(eq(organizations.id, org))
        .for('update');
      const existing = await this.row(tx, org);
      if (existing) return existing.externalAccountId;
      const [user] = await tx
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, tenant.userId));
      const id = await this.unavailableOnError(() =>
        accounts.create({ name: business!.name, email: user!.email, country: business!.country }),
      );
      await tx.insert(paymentAccounts).values({
        organizationId: org,
        provider: this.provider!.name,
        externalAccountId: id,
        createdByUserId: tenant.userId,
      });
      await recordAuditEvent(tx, {
        organizationId: org,
        actor: { type: 'user', userId: tenant.userId },
        action: 'payment_account.connected',
        entityType: 'organization',
        entityId: org,
        request: currentRequestContext(),
        metadata: { provider: this.provider!.name, accountId: id },
      });
      return id;
    });
    const base = `${this.config.publicUrl.replace(/\/$/, '')}/app/settings/business`;
    const url = await this.unavailableOnError(() =>
      accounts.onboardingLink(external, {
        refreshUrl: `${base}?payments=refresh`,
        returnUrl: `${base}?payments=return`,
      }),
    );
    return { url };
  }

  async refresh(tenant: TenantContext): Promise<PaymentAccount> {
    this.requireAccounts();
    return withTenant(this.database.db, tenant, async (tx) => {
      const row = await this.row(tx, tenant.organizationId, true);
      if (!row) {
        throw new ApiError(404, 'payment_account_not_found', 'Connect a Stripe account first.');
      }
      return this.present(await this.recheck(tx, row, { type: 'user', userId: tenant.userId }));
    });
  }

  /**
   * The account a customer's payment goes to, or null when the business cannot take payments
   * yet. Providers without accounts (the sandbox) need none: the result is `{ account: null }`.
   */
  async payableAccount(
    tx: Transaction,
    organizationId: string,
  ): Promise<{ account: string | null } | null> {
    if (!this.provider) return null;
    if (!this.provider.accounts) return { account: null };
    const row = await this.row(tx, organizationId, true);
    if (!row) return null;
    const stale = !row.checkedAt || Date.now() - row.checkedAt.getTime() > RECHECK_READY_MS;
    let current = row;
    if (stale || row.status !== 'ready') {
      try {
        current = await this.recheck(tx, row, { type: 'system' });
      } catch (error) {
        // Stripe is slow or down: a recently ready account stays usable, anything else waits.
        if (!(error instanceof ApiError)) throw error;
        this.logger.warn(`Could not re-check payment account ${row.externalAccountId}`);
      }
    }
    return current.status === 'ready' ? { account: current.externalAccountId } : null;
  }

  /** Read-only: whether the business can take payments, from what was last stored. */
  async canTakePayments(tx: Transaction, organizationId: string): Promise<boolean> {
    if (!this.provider) return false;
    if (!this.provider.accounts) return true;
    const row = await this.row(tx, organizationId);
    return row?.status === 'ready';
  }

  private async recheck(
    tx: Transaction,
    row: AccountRow,
    actor: { type: 'user'; userId: string } | { type: 'system' },
  ): Promise<AccountRow> {
    const accounts = this.requireAccounts();
    const state = await this.unavailableOnError(() => accounts.status(row.externalAccountId));
    const changed = state.status !== row.status;
    const [updated] = await tx
      .update(paymentAccounts)
      .set({
        status: state.status,
        detail: state.detail.slice(0, 500),
        checkedAt: new Date(),
        version: row.version + 1,
      })
      .where(
        and(eq(paymentAccounts.organizationId, row.organizationId), eq(paymentAccounts.id, row.id)),
      )
      .returning();
    if (changed) {
      await recordAuditEvent(tx, {
        organizationId: row.organizationId,
        actor,
        action: 'payment_account.status_changed',
        entityType: 'organization',
        entityId: row.organizationId,
        request: currentRequestContext(),
        metadata: {
          provider: row.provider,
          accountId: row.externalAccountId,
          from: row.status,
          to: state.status,
        },
      });
    }
    return updated!;
  }

  private async row(tx: Transaction, organizationId: string, lock = false) {
    const query = tx
      .select()
      .from(paymentAccounts)
      .where(eq(paymentAccounts.organizationId, organizationId));
    const [row] = lock ? await query.for('update') : await query;
    return row ?? null;
  }

  private present(row: AccountRow | null): PaymentAccount {
    const provider = this.provider;
    return {
      provider: provider?.name ?? null,
      required: Boolean(provider?.accounts),
      connected: Boolean(row),
      status: row?.status ?? null,
      detail: row?.detail ?? '',
      checkedAt: row?.checkedAt?.toISOString() ?? null,
    };
  }

  private requireAccounts(): ProviderAccounts {
    const accounts = this.provider?.accounts;
    if (!accounts) {
      throw new ApiError(
        404,
        'payment_accounts_not_used',
        'This installation does not connect business payment accounts.',
      );
    }
    return accounts;
  }

  private async unavailableOnError<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof ProviderUnavailableError) {
        this.logger.warn(`Payment provider account call failed: ${error.message}`);
        throw new ApiError(
          503,
          'payment_provider_unavailable',
          'Stripe is not responding. Try again in a few minutes.',
        );
      }
      throw error;
    }
  }
}
