import pg from 'pg';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from './schema/index.js';

export type Schema = typeof schema;
export type Database = NodePgDatabase<Schema>;
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** Anything that can run a query: the root database or an open transaction. */
export type DbExecutor = Database | Transaction;

export interface DatabaseOptions {
  url: string;
  /** Shown in pg_stat_activity, e.g. "fsm-api". */
  applicationName: string;
  maxConnections?: number;
  statementTimeoutMs?: number;
}

export interface DatabaseHandle {
  db: Database;
  /** Readiness probe: resolves when a trivial query succeeds. */
  ping(): Promise<void>;
  close(): Promise<void>;
}

export function createDatabase(options: DatabaseOptions): DatabaseHandle {
  const pool = new pg.Pool({
    connectionString: options.url,
    max: options.maxConnections ?? 10,
    application_name: options.applicationName,
    statement_timeout: options.statementTimeoutMs ?? 15_000,
    connectionTimeoutMillis: 5_000,
  });
  const db = drizzle(pool, { schema, casing: 'snake_case' });
  return {
    db,
    async ping() {
      await pool.query('select 1');
    },
    async close() {
      await pool.end();
    },
  };
}
