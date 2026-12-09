import pg from 'pg';
import { inject } from 'vitest';
import { createDatabase, type DatabaseHandle } from '../src/client.js';

export const urls = () => inject('databaseUrls');

/** Raw client for a given role, for asserting privileges and constraint errors. */
export async function connectAs(role: 'app' | 'worker' | 'migrator' | 'admin'): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: urls()[role] });
  await client.connect();
  return client;
}

export function appDatabase(): DatabaseHandle {
  return createDatabase({ url: urls().app, applicationName: 'fsm-test' });
}

/** Captures the SQLSTATE of a failing query (e.g. 23505 unique, 23503 FK, 42501 privilege). */
export async function sqlState(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return (
      (error as { code?: string; cause?: { code?: string } }).code ??
      (error as { cause?: { code?: string } }).cause?.code
    );
  }
}

let counter = 0;
export const unique = (prefix: string) => `${prefix}-${process.pid}-${Date.now()}-${++counter}`;
