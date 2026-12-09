import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { v7 as uuidv7 } from 'uuid';
import { runMigrations } from '../src/migrate.js';
import { connectAs, setContext, sqlState, unique, urls } from './helpers.js';

/** Inserts an organization with one role directly, as the API runtime role would. */
async function insertOrg(db: pg.Client) {
  const orgId = uuidv7();
  const roleId = uuidv7();
  await setContext(db, orgId);
  await db.query(
    `insert into organizations (id, name, display_name, slug, country_code, default_currency, timezone, locale)
     values ($1, 'Acme Ltd', 'Acme', $2, 'US', 'USD', 'America/Chicago', 'en-US')`,
    [orgId, unique('acme').toLowerCase()],
  );
  await db.query(`insert into roles (id, organization_id, name) values ($1, $2, 'Owner')`, [
    roleId,
    orgId,
  ]);
  return { orgId, roleId };
}

async function insertUser(db: pg.Client) {
  const id = uuidv7();
  await db.query(`insert into users (id, email, name) values ($1, $2, 'Test User')`, [
    id,
    `${unique('u')}@example.test`,
  ]);
  return id;
}

describe('[PLAT-005] migrations', () => {
  it('are idempotent when re-run', async () => {
    await expect(runMigrations(urls().migrator)).resolves.toBeUndefined();
  });
});

describe('[PLAT-006] tenant root and memberships', () => {
  let app: pg.Client;
  beforeAll(async () => {
    app = await connectAs('app');
  });
  afterAll(async () => {
    await app.end();
  });

  it('allows one membership per organization and user', async () => {
    const { orgId, roleId } = await insertOrg(app);
    const userId = await insertUser(app);
    const insert = () =>
      app.query(
        `insert into memberships (id, organization_id, user_id, role_id) values ($1, $2, $3, $4)`,
        [uuidv7(), orgId, userId, roleId],
      );
    await insert();
    expect(await sqlState(insert())).toBe('23505');
  });

  it('lets the same user belong to two organizations', async () => {
    const a = await insertOrg(app);
    const b = await insertOrg(app);
    const userId = await insertUser(app);
    for (const org of [a, b]) {
      await setContext(app, org.orgId);
      await app.query(
        `insert into memberships (id, organization_id, user_id, role_id) values ($1, $2, $3, $4)`,
        [uuidv7(), org.orgId, userId, org.roleId],
      );
    }
    // With only user context, RLS shows the user's own memberships across organizations.
    await setContext(app, null, userId);
    const { rowCount } = await app.query('select 1 from memberships where user_id = $1', [userId]);
    expect(rowCount).toBe(2);
  });

  it('rejects a membership that points at another organization’s role (composite FK)', async () => {
    const a = await insertOrg(app);
    const b = await insertOrg(app);
    const userId = await insertUser(app);
    await setContext(app, a.orgId);
    const state = await sqlState(
      app.query(
        `insert into memberships (id, organization_id, user_id, role_id) values ($1, $2, $3, $4)`,
        [uuidv7(), a.orgId, userId, b.roleId],
      ),
    );
    expect(state).toBe('23503');
  });

  it('rejects a role permission that points at another organization’s role', async () => {
    const a = await insertOrg(app);
    const b = await insertOrg(app);
    await setContext(app, a.orgId);
    const state = await sqlState(
      app.query(
        `insert into role_permissions (organization_id, role_id, permission_key) values ($1, $2, 'customer.read')`,
        [a.orgId, b.roleId],
      ),
    );
    expect(state).toBe('23503');
  });

  it('allows only one default branch per organization', async () => {
    const { orgId } = await insertOrg(app);
    const insert = (name: string) =>
      app.query(
        `insert into branches (id, organization_id, name, timezone, is_default) values ($1, $2, $3, 'UTC', true)`,
        [uuidv7(), orgId, name],
      );
    await insert('Main');
    expect(await sqlState(insert('Second'))).toBe('23505');
  });

  it('validates slug, country and currency formats', async () => {
    const bad = async (slug: string, country: string, currency: string) => {
      const id = uuidv7();
      await setContext(app, id);
      return sqlState(
        app.query(
          `insert into organizations (id, name, display_name, slug, country_code, default_currency, timezone, locale)
           values ($1, 'X', 'X', $2, $3, $4, 'UTC', 'en')`,
          [id, slug, country, currency],
        ),
      );
    };
    expect(await bad('Bad Slug', 'US', 'USD')).toBe('23514');
    expect(await bad(unique('ok').toLowerCase(), 'us', 'USD')).toBe('23514');
    expect(await bad(unique('ok').toLowerCase(), 'US', 'usd')).toBe('23514');
  });

  it('maintains updated_at on update', async () => {
    const { orgId } = await insertOrg(app);
    const before = await app.query('select updated_at from organizations where id = $1', [orgId]);
    await new Promise((r) => setTimeout(r, 20));
    await app.query(`update organizations set display_name = 'Renamed' where id = $1`, [orgId]);
    const after = await app.query('select updated_at from organizations where id = $1', [orgId]);
    expect(after.rows[0].updated_at.getTime()).toBeGreaterThan(before.rows[0].updated_at.getTime());
  });

  it('treats user email as case-insensitive and unique', async () => {
    const email = `${unique('case')}@example.test`;
    await app.query(`insert into users (id, email, name) values ($1, $2, 'A')`, [uuidv7(), email]);
    const state = await sqlState(
      app.query(`insert into users (id, email, name) values ($1, $2, 'B')`, [
        uuidv7(),
        email.toUpperCase(),
      ]),
    );
    expect(state).toBe('23505');
  });
});

describe('[PLAT-005] runtime role privileges', () => {
  it('fsm_app cannot change the schema', async () => {
    const app = await connectAs('app');
    try {
      expect(await sqlState(app.query('create table nope (id int)'))).toBe('42501');
      expect(await sqlState(app.query('alter table users add column nope int'))).toBe('42501');
    } finally {
      await app.end();
    }
  });

  it('fsm_app cannot read drizzle migration bookkeeping', async () => {
    const app = await connectAs('app');
    try {
      expect(await sqlState(app.query('select * from drizzle.__drizzle_migrations'))).toBe('42501');
    } finally {
      await app.end();
    }
  });
});
