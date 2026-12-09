/**
 * Test-only helpers: create an isolated database, apply migrations as fsm_migrator and hand back
 * connection URLs for each runtime role. Never import from production code.
 */
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { runMigrations } from './migrate.js';

const ROLES_SQL = new URL('../../../infrastructure/postgres/roles.sql', import.meta.url);
// Local/CI-only passwords, matching infrastructure/postgres/roles.sql.
const ROLE_PASSWORDS = {
  fsm_migrator: 'fsm_migrator_dev',
  fsm_app: 'fsm_app_dev',
  fsm_worker: 'fsm_worker_dev',
} as const;

export interface TestDatabaseUrls {
  admin: string;
  migrator: string;
  app: string;
  worker: string;
}

function urlFor(adminUrl: string, role: keyof typeof ROLE_PASSWORDS, database: string): string {
  const url = new URL(adminUrl);
  url.username = role;
  url.password = ROLE_PASSWORDS[role];
  url.pathname = `/${database}`;
  return url.toString();
}

export function adminUrlFromEnv(): string {
  return process.env.DATABASE_ADMIN_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres';
}

/** Drops and recreates `name`, ensures roles exist and applies all migrations. */
export async function createTestDatabase(name: string): Promise<TestDatabaseUrls> {
  if (!/^fsm_test_[a-z0-9_]+$/.test(name)) {
    throw new Error(`Test database name must match fsm_test_*: ${name}`);
  }
  const admin = adminUrlFromEnv();
  const client = new pg.Client({ connectionString: admin });
  await client.connect();
  try {
    // Several packages bootstrap in parallel; serialise role creation.
    await client.query('select pg_advisory_lock(727001)');
    await client.query(await readFile(ROLES_SQL, 'utf8'));
    await client.query('select pg_advisory_unlock(727001)');
    await client.query(`drop database if exists ${name} with (force)`);
    await client.query(`create database ${name} owner fsm_migrator`);
  } finally {
    await client.end();
  }
  const urls: TestDatabaseUrls = {
    admin: Object.assign(new URL(admin), { pathname: `/${name}` }).toString(),
    migrator: urlFor(admin, 'fsm_migrator', name),
    app: urlFor(admin, 'fsm_app', name),
    worker: urlFor(admin, 'fsm_worker', name),
  };
  await runMigrations(urls.migrator);
  return urls;
}
