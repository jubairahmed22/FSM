import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { v7 as uuidv7 } from 'uuid';
import { sql } from 'drizzle-orm';
import type { DatabaseHandle } from '../src/client.js';
import { withTenant, withUser } from '../src/tenant.js';
import { appDatabase, connectAs, setContext, sqlState, unique } from './helpers.js';

/** Row-level security: defence in depth for tenant isolation (PRD 11.2, ADR-0003). */
describe('[PRD 11.2] row-level security', () => {
  let app: pg.Client;
  let handle: DatabaseHandle;
  const orgs: { orgId: string; roleId: string }[] = [];
  let userId: string;

  beforeAll(async () => {
    app = await connectAs('app');
    handle = appDatabase();
    userId = uuidv7();
    await app.query(`insert into users (id, email, name) values ($1, $2, 'RLS User')`, [
      userId,
      `${unique('rls')}@example.test`,
    ]);
    for (let i = 0; i < 2; i++) {
      const orgId = uuidv7();
      const roleId = uuidv7();
      await setContext(app, orgId);
      await app.query(
        `insert into organizations (id, name, display_name, slug, country_code, default_currency, timezone, locale)
         values ($1, 'RLS', 'RLS', $2, 'US', 'USD', 'UTC', 'en-US')`,
        [orgId, unique('rls').toLowerCase()],
      );
      await app.query(`insert into roles (id, organization_id, name) values ($1, $2, 'Owner')`, [
        roleId,
        orgId,
      ]);
      await app.query(
        `insert into branches (id, organization_id, name, timezone) values ($1, $2, 'Main', 'UTC')`,
        [uuidv7(), orgId],
      );
      orgs.push({ orgId, roleId });
    }
    // The user belongs to the first organization only.
    await setContext(app, orgs[0]!.orgId);
    await app.query(
      `insert into memberships (id, organization_id, user_id, role_id) values ($1, $2, $3, $4)`,
      [uuidv7(), orgs[0]!.orgId, userId, orgs[0]!.roleId],
    );
    await setContext(app, null);
  });

  afterAll(async () => {
    await app.end();
    await handle.close();
  });

  const ids = (rows: { organization_id?: string; id?: string }[]) =>
    rows.map((r) => r.organization_id ?? r.id).filter((id) => orgs.some((o) => o.orgId === id));

  it('shows no tenant rows without context (fail closed)', async () => {
    await setContext(app, null);
    for (const table of [
      'organizations',
      'branches',
      'roles',
      'memberships',
      'audit_events',
      'outbox_events',
    ]) {
      const { rowCount } = await app.query(`select 1 from ${table}`);
      expect(rowCount, table).toBe(0);
    }
  });

  it('shows only the current tenant’s rows', async () => {
    const [a, b] = orgs as [(typeof orgs)[0], (typeof orgs)[0]];
    await setContext(app, a.orgId);
    expect(ids((await app.query('select organization_id from branches')).rows)).toEqual([a.orgId]);
    expect(ids((await app.query('select organization_id from roles')).rows)).toEqual([a.orgId]);
    const other = await app.query('select 1 from roles where id = $1', [b.roleId]);
    expect(other.rowCount).toBe(0);
    await setContext(app, null);
  });

  it('refuses writes into another tenant', async () => {
    const [a, b] = orgs as [(typeof orgs)[0], (typeof orgs)[0]];
    await setContext(app, a.orgId);
    const state = await sqlState(
      app.query(
        `insert into branches (id, organization_id, name, timezone) values ($1, $2, 'Sneaky', 'UTC')`,
        [uuidv7(), b.orgId],
      ),
    );
    expect(state).toBe('42501');
    const updated = await app.query(
      `update branches set name = 'Hijacked' where organization_id = $1`,
      [b.orgId],
    );
    expect(updated.rowCount).toBe(0);
    await setContext(app, null);
  });

  it('with only user context, shows the user’s memberships, organizations and roles', async () => {
    await setContext(app, null, userId);
    expect(ids((await app.query('select id from organizations')).rows)).toEqual([orgs[0]!.orgId]);
    expect(ids((await app.query('select organization_id from memberships')).rows)).toEqual([
      orgs[0]!.orgId,
    ]);
    expect(ids((await app.query('select organization_id from roles')).rows)).toEqual([
      orgs[0]!.orgId,
    ]);
    // Branches are tenant data, not membership data.
    expect((await app.query('select 1 from branches')).rowCount).toBe(0);
    await setContext(app, null);
  });

  it('withTenant sets context for the transaction only', async () => {
    const [a] = orgs as [(typeof orgs)[0]];
    const inside = await withTenant(handle.db, { organizationId: a.orgId }, (tx) =>
      tx.execute(sql`select count(*)::int as n from branches`),
    );
    expect((inside.rows[0] as { n: number }).n).toBe(1);
    const outside = await handle.db.execute(sql`select count(*)::int as n from branches`);
    expect((outside.rows[0] as { n: number }).n).toBe(0);
  });

  it('withUser exposes only the user’s organizations', async () => {
    const visible = await withUser(handle.db, userId, (tx) =>
      tx.execute(sql`select id from organizations`),
    );
    expect(ids(visible.rows as { id: string }[])).toEqual([orgs[0]!.orgId]);
  });

  it('lets the worker role read every tenant’s outbox but not their business tables', async () => {
    for (const { orgId } of orgs) {
      await setContext(app, orgId);
      await app.query(
        `insert into outbox_events (id, organization_id, event_type, aggregate_type, aggregate_id) values ($1, $2, 'rls.test', 'organization', $2)`,
        [uuidv7(), orgId],
      );
    }
    await setContext(app, null);
    const worker = await connectAs('worker');
    try {
      const events = await worker.query(
        `select organization_id from outbox_events where event_type = 'rls.test'`,
      );
      expect(new Set(ids(events.rows))).toEqual(new Set(orgs.map((o) => o.orgId)));
      expect((await worker.query('select 1 from branches')).rowCount).toBe(0);
    } finally {
      await worker.end();
    }
  });

  it('every table with an organization_id column has row-level security and a policy', async () => {
    const migrator = await connectAs('migrator');
    try {
      const { rows } = await migrator.query<{ table: string; rls: boolean; policies: number }>(
        `select c.relname as table, c.relrowsecurity as rls,
                (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
         join pg_attribute a on a.attrelid = c.oid and a.attname = 'organization_id' and not a.attisdropped
         where c.relkind = 'r'
         order by 1`,
      );
      expect(rows.length).toBeGreaterThanOrEqual(12);
      expect(rows.filter((r) => !r.rls || r.policies === 0).map((r) => r.table)).toEqual([]);
    } finally {
      await migrator.end();
    }
  });
});
