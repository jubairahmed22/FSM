import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import { v7 as uuidv7 } from 'uuid';
import { createDatabase, type DatabaseHandle } from '@fsm/database';
import { ROLE_TEMPLATES, SYSTEM_ROLE_KEYS } from '@fsm/domain';
import { ApiError } from '../src/common/api-error.js';
import { provisionOrganization } from '../src/modules/organizations/provision-organization.js';

let seq = 0;
const slug = () => `org-${process.pid}-${Date.now()}-${++seq}`;
const organization = (overrides = {}) => ({
  name: 'Northwind Plumbing LLC',
  displayName: 'Northwind Plumbing',
  slug: slug(),
  countryCode: 'US',
  defaultCurrency: 'USD',
  timezone: 'America/Chicago',
  locale: 'en-US',
  ...overrides,
});

describe('[ORG-001][PLAT-006] provision organization', () => {
  let handle: DatabaseHandle;
  let sql: pg.Client;

  const createUser = async (status = 'active') => {
    const id = uuidv7();
    await sql.query('insert into users (id, email, name, status) values ($1, $2, $3, $4)', [
      id,
      `${id}@example.test`,
      'Olivia Owner',
      status,
    ]);
    return id;
  };
  const count = async (table: string, orgId?: string) =>
    Number(
      (
        await sql.query(
          `select count(*) from ${table}${orgId ? ' where organization_id = $1' : ''}`,
          orgId ? [orgId] : [],
        )
      ).rows[0].count,
    );

  beforeAll(async () => {
    handle = createDatabase({ url: inject('databaseUrls').app, applicationName: 'fsm-test' });
    // Assertions read as the schema owner, which row-level security does not filter.
    sql = new pg.Client({ connectionString: inject('databaseUrls').migrator });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.end();
    await handle.close();
  });

  it('creates the organization with its explicit defaults, default branch, roles and owner membership', async () => {
    const ownerUserId = await createUser();
    const input = organization();
    const result = await provisionOrganization(handle.db, {
      ownerUserId,
      organization: input,
      request: { requestId: 'req-org-1', ipAddress: '198.51.100.4', userAgent: 'vitest' },
    });

    const org = (
      await sql.query('select * from organizations where id = $1', [result.organizationId])
    ).rows[0];
    expect(org).toMatchObject({
      name: input.name,
      display_name: input.displayName,
      slug: input.slug,
      country_code: 'US',
      default_currency: 'USD',
      timezone: 'America/Chicago',
      locale: 'en-US',
      status: 'active',
    });

    const branch = (
      await sql.query('select * from branches where id = $1', [result.defaultBranchId])
    ).rows[0];
    expect(branch).toMatchObject({
      is_default: true,
      timezone: 'America/Chicago',
      organization_id: org.id,
    });

    const roles = (
      await sql.query('select id, system_key from roles where organization_id = $1', [org.id])
    ).rows;
    expect(roles.map((r) => r.system_key).sort()).toEqual([...SYSTEM_ROLE_KEYS].sort());

    for (const key of SYSTEM_ROLE_KEYS) {
      const perms = (
        await sql.query('select permission_key from role_permissions where role_id = $1', [
          result.roleIds[key],
        ])
      ).rows.map((r) => r.permission_key);
      expect(perms.sort(), key).toEqual([...ROLE_TEMPLATES[key].permissions].sort());
    }

    const membership = (
      await sql.query('select * from memberships where id = $1', [result.ownerMembershipId])
    ).rows[0];
    expect(membership).toMatchObject({
      user_id: ownerUserId,
      role_id: result.roleIds.owner,
      status: 'active',
    });
  });

  it('records an audit event with actor and request context, and an outbox event', async () => {
    const ownerUserId = await createUser();
    const { organizationId } = await provisionOrganization(handle.db, {
      ownerUserId,
      organization: organization(),
      request: { requestId: 'req-org-2', ipAddress: '198.51.100.5', userAgent: 'vitest' },
    });
    const audit = (
      await sql.query('select * from audit_events where organization_id = $1', [organizationId])
    ).rows;
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: 'organization.created',
      actor_type: 'user',
      actor_user_id: ownerUserId,
      entity_type: 'organization',
      entity_id: organizationId,
      request_id: 'req-org-2',
      ip_address: '198.51.100.5',
    });
    const outbox = (
      await sql.query('select event_type from outbox_events where organization_id = $1', [
        organizationId,
      ])
    ).rows;
    expect(outbox).toEqual([{ event_type: 'organization.created' }]);
  });

  it('rejects a taken slug with 409 and leaves no partial records', async () => {
    const ownerUserId = await createUser();
    const input = organization();
    await provisionOrganization(handle.db, { ownerUserId, organization: input });
    const tables = ['organizations', 'roles', 'memberships', 'audit_events', 'outbox_events'];
    const snapshot = async () => {
      const counts: number[] = [];
      for (const table of tables) counts.push(await count(table));
      return counts;
    };
    const before = await snapshot();

    const error = await provisionOrganization(handle.db, {
      ownerUserId,
      organization: { ...input, name: 'Copycat' },
    }).catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, code: 'organization_slug_taken' });

    expect(await snapshot()).toEqual(before);
  });

  it('refuses a disabled or unknown owner', async () => {
    const disabled = await createUser('disabled');
    for (const ownerUserId of [disabled, uuidv7()]) {
      await expect(
        provisionOrganization(handle.db, { ownerUserId, organization: organization() }),
      ).rejects.toMatchObject({ status: 422, code: 'owner_not_active' });
    }
  });

  it('refuses defaults the platform cannot format', async () => {
    const ownerUserId = await createUser();
    await expect(
      provisionOrganization(handle.db, {
        ownerUserId,
        organization: organization({ timezone: 'Nowhere/City' }),
      }),
    ).rejects.toThrow(/Unknown IANA time zone/);
  });
});
