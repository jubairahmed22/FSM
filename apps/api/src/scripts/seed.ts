/**
 * PLAT-009 development/demo seed. Creates two clearly labelled DEMO organizations with one user
 * per system role, using the same provisioning code path as production. Idempotent: existing demo
 * organizations are left untouched. Refuses to run in production.
 *
 * Extended as epics land (customers in Sprint 3, jobs in EPIC-07).
 */
import { createDatabase, eq, memberships, organizations, users } from '@fsm/database';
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

async function ensureUser(email: string, name: string): Promise<string> {
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
  if (existing) return existing.id;
  const [created] = await db.insert(users).values({ email, name }).returning({ id: users.id });
  return created!.id;
}

try {
  for (const demo of DEMO_ORGS) {
    const [existing] = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, demo.organization.slug));
    if (existing) {
      console.log(`= ${demo.organization.displayName} already exists (${existing.id})`);
      continue;
    }

    const ownerId = await ensureUser(emailFor(demo.key, 'owner'), `DEMO ${demo.key} Owner`);
    const { organizationId, roleIds } = await provisionOrganization(db, {
      ownerUserId: ownerId,
      organization: demo.organization,
    });

    for (const role of SYSTEM_ROLE_KEYS.filter((r) => r !== 'owner')) {
      const userId = await ensureUser(
        emailFor(demo.key, role),
        `DEMO ${demo.key} ${ROLE_TEMPLATES[role].name}`,
      );
      await db.insert(memberships).values({ organizationId, userId, roleId: roleIds[role] });
    }

    console.log(`+ ${demo.organization.displayName} (${organizationId})`);
    for (const role of SYSTEM_ROLE_KEYS)
      console.log(`    ${role.padEnd(10)} ${emailFor(demo.key, role)}`);
  }
} finally {
  await database.close();
}
