/**
 * PLAT-009 development/demo seed. Creates two clearly labelled DEMO organizations with one user
 * per system role, using the same provisioning code path as production. Idempotent: existing demo
 * organizations are left untouched. Refuses to run in production.
 *
 * Extended as epics land (customers in Sprint 3, jobs in EPIC-07).
 */
import { hashPassword } from 'better-auth/crypto';
import {
  accounts,
  and,
  createDatabase,
  eq,
  memberships,
  organizations,
  users,
  withTenant,
  withUser,
} from '@fsm/database';
import { SYSTEM_ROLE_KEYS, ROLE_TEMPLATES, type SystemRoleKey } from '@fsm/domain';
import { loadConfig } from '../config.js';
import { provisionOrganization } from '../modules/organizations/provision-organization.js';

const config = loadConfig();
if (config.nodeEnv === 'production' || process.env.FSM_ALLOW_SEED === 'false') {
  console.error('Refusing to seed: demo data is for development and demo environments only.');
  process.exit(1);
}

const DEMO_ORGS = [
  {
    key: 'northwind',
    organization: {
      name: 'DEMO Northwind Plumbing LLC',
      displayName: 'DEMO Northwind Plumbing',
      slug: 'demo-northwind',
      countryCode: 'US',
      defaultCurrency: 'USD',
      timezone: 'America/Chicago',
      locale: 'en-US',
    },
  },
  {
    key: 'brightside',
    organization: {
      name: 'DEMO Brightside Cleaning Ltd',
      displayName: 'DEMO Brightside Cleaning',
      slug: 'demo-brightside',
      countryCode: 'GB',
      defaultCurrency: 'GBP',
      timezone: 'Europe/London',
      locale: 'en-GB',
    },
  },
] as const;

// Reserved .test domain (RFC 2606): these addresses can never receive real mail.
const emailFor = (org: string, role: SystemRoleKey) =>
  `${role.replace('_', '-')}@${org}.demo.fsm.test`;

const database = createDatabase({ url: config.databaseUrl, applicationName: 'fsm-seed' });
const { db } = database;

/** Shared demo password, printed below. Demo environments only. */
const DEMO_PASSWORD = 'demo-password-2026';

async function ensureUser(email: string, name: string): Promise<string> {
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
  const userId =
    existing?.id ??
    (await db.insert(users).values({ email, name }).returning({ id: users.id }))[0]!.id;
  const [credential] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), eq(accounts.providerId, 'credential')));
  if (!credential) {
    await db.insert(accounts).values({
      userId,
      accountId: userId,
      providerId: 'credential',
      password: await hashPassword(DEMO_PASSWORD),
    });
  }
  return userId;
}

try {
  for (const demo of DEMO_ORGS) {
    const ownerId = await ensureUser(emailFor(demo.key, 'owner'), `DEMO ${demo.key} Owner`);
    // Row-level security: the owner can see the organizations they belong to.
    const [existing] = await withUser(db, ownerId, (tx) =>
      tx
        .select({ id: organizations.id })
        .from(organizations)
        .where(eq(organizations.slug, demo.organization.slug)),
    );
    if (existing) {
      for (const role of SYSTEM_ROLE_KEYS) {
        await ensureUser(emailFor(demo.key, role), `DEMO ${demo.key} ${ROLE_TEMPLATES[role].name}`);
      }
      console.log(`= ${demo.organization.displayName} already exists (${existing.id})`);
      continue;
    }

    const { organizationId, roleIds } = await provisionOrganization(db, {
      ownerUserId: ownerId,
      organization: demo.organization,
    });

    for (const role of SYSTEM_ROLE_KEYS.filter((r) => r !== 'owner')) {
      const userId = await ensureUser(
        emailFor(demo.key, role),
        `DEMO ${demo.key} ${ROLE_TEMPLATES[role].name}`,
      );
      await withTenant(db, { organizationId }, (tx) =>
        tx.insert(memberships).values({ organizationId, userId, roleId: roleIds[role] }),
      );
    }

    console.log(`+ ${demo.organization.displayName} (${organizationId})`);
    for (const role of SYSTEM_ROLE_KEYS)
      console.log(`    ${role.padEnd(10)} ${emailFor(demo.key, role)}`);
  }
  console.log(`Demo password for every demo user: ${DEMO_PASSWORD}`);
} finally {
  await database.close();
}
