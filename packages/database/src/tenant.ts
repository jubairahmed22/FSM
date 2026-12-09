import { sql } from 'drizzle-orm';
import type { Database, Transaction } from './client.js';

export interface TenantScope {
  organizationId: string;
  userId?: string | null;
}

/**
 * Runs `fn` in a transaction with row-level security context set (ADR-0003). Tenant tables are
 * invisible to runtime roles outside such a transaction, so a forgotten scope fails closed.
 */
export function withTenant<T>(
  db: Database,
  scope: TenantScope,
  fn: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('app.org_id', ${scope.organizationId}, true), set_config('app.user_id', ${scope.userId ?? ''}, true)`,
    );
    return fn(tx);
  });
}

/** User-scoped transaction: sees only the user's own memberships and their organizations/roles. */
export function withUser<T>(
  db: Database,
  userId: string,
  fn: (tx: Transaction) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
    return fn(tx);
  });
}
