/**
 * PLAT-009 development/demo seed. Creates two clearly labelled DEMO organizations with one user
 * per system role, using the same provisioning code path as production. Idempotent: existing demo
 * organizations are left untouched. Refuses to run in production.
 *
 * Extended as epics land: customers with service locations (Sprint 3), a service catalog and
 * requests (Sprint 4); jobs come with EPIC-07.
 */
import { hashPassword } from 'better-auth/crypto';
import {
  accounts,
  allocateDocumentNumber,
  and,
  branches,
  catalogItems,
  requests,
  serviceCategories,
  createDatabase,
  customers,
  desc,
  eq,
  jobs,
  jobVisits,
  memberships,
  organizations,
  quoteLineItems,
  quotes,
  serviceLocations,
  sql,
  users,
  visitAssignments,
  withTenant,
  withUser,
} from '@fsm/database';
import {
  computeTotals,
  currencyMinorDigits,
  ROLE_TEMPLATES,
  SYSTEM_ROLE_KEYS,
  type SystemRoleKey,
  wallTimeToInstant,
} from '@fsm/domain';
import { loadConfig } from '../config.js';
import { displayNameOf, phoneDigitsOf } from '../modules/customers/customer-rules.js';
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

type DemoCustomer = {
  customerType: 'individual' | 'business';
  firstName?: string;
  lastName?: string;
  companyName?: string;
  email: string;
  phone: string;
  tags: string[];
  location: { name?: string; line1: string; city: string; region?: string; postalCode: string };
};

const DEMO_CUSTOMERS: Record<(typeof DEMO_ORGS)[number]['key'], DemoCustomer[]> = {
  northwind: [
    {
      customerType: 'individual',
      firstName: 'Maria',
      lastName: 'Lopez',
      email: 'maria.lopez@customers.demo.fsm.test',
      phone: '+1 312 555 0101',
      tags: ['residential'],
      location: {
        name: 'Home',
        line1: '418 W Belden Ave',
        city: 'Chicago',
        region: 'IL',
        postalCode: '60614',
      },
    },
    {
      customerType: 'business',
      companyName: 'DEMO Lakeview Property Group',
      firstName: 'Sam',
      lastName: 'Patel',
      email: 'facilities@lakeview.demo.fsm.test',
      phone: '+1 312 555 0102',
      tags: ['commercial', 'property-manager'],
      location: {
        name: 'Tower A',
        line1: '3100 N Lake Shore Dr',
        city: 'Chicago',
        region: 'IL',
        postalCode: '60657',
      },
    },
    {
      customerType: 'individual',
      firstName: 'James',
      lastName: 'Okafor',
      email: 'james.okafor@customers.demo.fsm.test',
      phone: '+1 773 555 0103',
      tags: ['residential', 'vip'],
      location: { line1: '2207 W Cortland St', city: 'Chicago', region: 'IL', postalCode: '60647' },
    },
    {
      customerType: 'business',
      companyName: 'DEMO Midway Diner',
      email: 'owner@midwaydiner.demo.fsm.test',
      phone: '+1 773 555 0104',
      tags: ['commercial', 'restaurant'],
      location: { line1: '5700 S Cicero Ave', city: 'Chicago', region: 'IL', postalCode: '60638' },
    },
  ],
  brightside: [
    {
      customerType: 'individual',
      firstName: 'Olivia',
      lastName: 'Hughes',
      email: 'olivia.hughes@customers.demo.fsm.test',
      phone: '+44 20 7946 0101',
      tags: ['domestic'],
      location: {
        name: 'Flat',
        line1: '12 Albert Embankment',
        city: 'London',
        postalCode: 'SE1 7SP',
      },
    },
    {
      customerType: 'business',
      companyName: 'DEMO Thames Office Suites',
      firstName: 'Priya',
      lastName: 'Shah',
      email: 'facilities@thames.demo.fsm.test',
      phone: '+44 20 7946 0102',
      tags: ['commercial'],
      location: {
        name: 'Main office',
        line1: '1 Canada Square',
        city: 'London',
        postalCode: 'E14 5AB',
      },
    },
    {
      customerType: 'individual',
      firstName: 'George',
      lastName: 'Evans',
      email: 'george.evans@customers.demo.fsm.test',
      phone: '+44 161 496 0103',
      tags: ['domestic', 'end-of-tenancy'],
      location: { line1: '8 Deansgate', city: 'Manchester', postalCode: 'M3 2BW' },
    },
  ],
};

/** Adds demo customers to a demo organization that has none (safe to run repeatedly). */
async function ensureDemoCustomers(organizationId: string, demo: (typeof DEMO_ORGS)[number]) {
  await withTenant(db, { organizationId }, async (tx) => {
    const [{ count }] = (await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(customers)) as [{ count: number }];
    if (count > 0) return;
    const [branch] = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(eq(branches.isDefault, true));
    for (const c of DEMO_CUSTOMERS[demo.key]) {
      const [row] = await tx
        .insert(customers)
        .values({
          organizationId,
          branchId: branch!.id,
          customerType: c.customerType,
          displayName: displayNameOf(c),
          firstName: c.firstName ?? null,
          lastName: c.lastName ?? null,
          companyName: c.companyName ?? null,
          email: c.email,
          phone: c.phone,
          phoneDigits: phoneDigitsOf(c.phone),
          tags: c.tags,
        })
        .returning({ id: customers.id });
      await tx.insert(serviceLocations).values({
        organizationId,
        customerId: row!.id,
        ...c.location,
        countryCode: demo.organization.countryCode,
        timezone: demo.organization.timezone,
      });
    }
    console.log(`    + ${DEMO_CUSTOMERS[demo.key].length} demo customers`);
  });
}

const DEMO_CATALOG = [
  {
    category: 'Repairs',
    items: [
      {
        itemType: 'service',
        name: 'Diagnostic visit',
        unit: 'each',
        unitPrice: '95',
        internalCost: '40',
        defaultDurationMinutes: 60,
      },
      {
        itemType: 'service',
        name: 'Labour',
        unit: 'hour',
        unitPrice: '78.5',
        internalCost: '32',
        defaultDurationMinutes: 60,
      },
      {
        itemType: 'material',
        name: 'Compression fitting 15mm',
        unit: 'each',
        unitPrice: '3.85',
        internalCost: '1.2',
      },
    ],
  },
  {
    category: 'Maintenance',
    items: [
      {
        itemType: 'service',
        name: 'Annual service',
        unit: 'each',
        unitPrice: '119',
        internalCost: '45',
        defaultDurationMinutes: 90,
      },
      {
        itemType: 'fee',
        name: 'Out-of-hours call-out',
        unit: 'each',
        unitPrice: '65',
        taxTreatment: 'exempt',
      },
      { itemType: 'discount', name: 'Service plan discount', unit: 'each', unitPrice: '15' },
    ],
  },
] as const;

const DEMO_REQUESTS = [
  {
    title: 'No hot water',
    description: 'Boiler shows error E119 since this morning.',
    source: 'phone',
    preferredWindow: 'morning',
  },
  {
    title: 'Dripping kitchen tap',
    description: 'Constant drip; customer is home after 2pm.',
    source: 'email',
    preferredWindow: 'afternoon',
  },
  {
    title: 'Annual boiler service',
    description: 'Booked last year; wants the same technician.',
    source: 'website',
    preferredWindow: 'any',
  },
] as const;

/** Adds a small catalog and a few open requests when the organization has none. */
async function ensureDemoCatalogAndRequests(organizationId: string, dispatcherEmail: string) {
  await withTenant(db, { organizationId }, async (tx) => {
    const [{ count: itemCount }] = (await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(catalogItems)) as [{ count: number }];
    if (itemCount === 0) {
      for (const group of DEMO_CATALOG) {
        const [category] = await tx
          .insert(serviceCategories)
          .values({ organizationId, name: group.category })
          .returning({ id: serviceCategories.id });
        await tx
          .insert(catalogItems)
          .values(
            group.items.map((item) => ({ organizationId, categoryId: category!.id, ...item })),
          );
      }
      console.log('    + demo service catalog');
    }

    const [{ count: requestCount }] = (await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(requests)) as [{ count: number }];
    if (requestCount > 0) return;
    const demoCustomers = await tx
      .select({ id: customers.id, branchId: customers.branchId })
      .from(customers)
      .orderBy(customers.displayName)
      .limit(DEMO_REQUESTS.length);
    const [dispatcher] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, dispatcherEmail));
    for (const [i, r] of DEMO_REQUESTS.entries()) {
      const customer = demoCustomers[i % demoCustomers.length]!;
      await tx.insert(requests).values({
        organizationId,
        branchId: customer.branchId,
        customerId: customer.id,
        number: await allocateDocumentNumber(tx, organizationId, 'request'),
        ...r,
        assigneeUserId: i === 0 ? (dispatcher?.id ?? null) : null,
      });
    }
    console.log(`    + ${DEMO_REQUESTS.length} demo requests`);
  });
}

/** One draft quote from the first request whose customer has a location (QUO-001/002). */
async function ensureDemoQuote(organizationId: string) {
  await withTenant(db, { organizationId }, async (tx) => {
    const [{ count }] = (await tx.select({ count: sql<number>`count(*)::int` }).from(quotes)) as [
      { count: number },
    ];
    if (count > 0) return;
    const [source] = await tx
      .select({
        requestId: requests.id,
        title: requests.title,
        customerId: requests.customerId,
        branchId: requests.branchId,
        locationId: serviceLocations.id,
      })
      .from(requests)
      .innerJoin(serviceLocations, eq(serviceLocations.customerId, requests.customerId))
      .orderBy(requests.number)
      .limit(1);
    const items = await tx
      .select()
      .from(catalogItems)
      .where(eq(catalogItems.status, 'active'))
      .orderBy(catalogItems.name)
      .limit(2);
    const [org] = await tx
      .select({ currency: organizations.defaultCurrency })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    if (!source || items.length === 0 || !org) return;
    const lines = items.map((item) => ({
      catalogItemId: item.id,
      itemType: item.itemType,
      name: item.name,
      description: item.description,
      unit: item.unit,
      quantity: '1',
      unitPrice: item.unitPrice,
      unitCost: item.internalCost,
      taxTreatment: item.taxTreatment,
    }));
    const result = computeTotals(lines, '0', currencyMinorDigits(org.currency));
    if (!result.ok) return;
    const t = result.totals;
    const [quote] = await tx
      .insert(quotes)
      .values({
        organizationId,
        branchId: source.branchId,
        number: await allocateDocumentNumber(tx, organizationId, 'quote'),
        customerId: source.customerId,
        serviceLocationId: source.locationId,
        requestId: source.requestId,
        title: source.title,
        currency: org.currency,
        issueDate: sql`current_date`,
        expiryDate: sql`current_date + 30`,
        subtotalMinor: t.subtotalMinor,
        discountMinor: t.discountMinor,
        taxMinor: t.taxMinor,
        totalMinor: t.totalMinor,
      })
      .returning({ id: quotes.id });
    await tx.insert(quoteLineItems).values(
      lines.map((line, position) => ({
        ...line,
        organizationId,
        quoteId: quote!.id,
        position,
        lineTotalMinor: t.lines[position]!,
      })),
    );
    await tx
      .update(requests)
      .set({ status: 'quoted', statusChangedAt: sql`now()` })
      .where(eq(requests.id, source.requestId));
    console.log('    + demo draft quote');
  });
}

/** A demo job with one visit tomorrow morning (org time) assigned to the technician. */
async function ensureDemoJob(organizationId: string, technicianEmail: string) {
  const [tech] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, technicianEmail));
  await withTenant(db, { organizationId }, async (tx) => {
    const [{ count }] = (await tx.select({ count: sql<number>`count(*)::int` }).from(jobs)) as [
      { count: number },
    ];
    if (count > 0) return;
    const [source] = await tx
      .select({
        customerId: serviceLocations.customerId,
        locationId: serviceLocations.id,
        branchId: branches.id,
        currency: organizations.defaultCurrency,
        timezone: organizations.timezone,
        tomorrow: sql<string>`((now() at time zone ${organizations.timezone})::date + 1)::text`,
      })
      .from(serviceLocations)
      .innerJoin(organizations, eq(organizations.id, serviceLocations.organizationId))
      .innerJoin(branches, eq(branches.organizationId, serviceLocations.organizationId))
      .orderBy(desc(serviceLocations.id))
      .limit(1);
    if (!source) return;
    const [job] = await tx
      .insert(jobs)
      .values({
        organizationId,
        branchId: source.branchId,
        number: await allocateDocumentNumber(tx, organizationId, 'job'),
        customerId: source.customerId,
        serviceLocationId: source.locationId,
        title: 'Seasonal maintenance visit',
        description: 'Inspect and service the system before the season.',
        status: 'scheduled',
        expectedDurationMinutes: 120,
        instructions: 'Ring the side door bell.',
        currency: source.currency,
      })
      .returning({ id: jobs.id });
    const start = wallTimeToInstant(source.tomorrow, '09:00', source.timezone)!;
    const [visit] = await tx
      .insert(jobVisits)
      .values({
        organizationId,
        jobId: job!.id,
        status: 'scheduled',
        startAt: new Date(start),
        endAt: new Date(start + 2 * 3_600_000),
        timezone: source.timezone,
      })
      .returning({ id: jobVisits.id });
    if (tech) {
      await tx
        .insert(visitAssignments)
        .values({ organizationId, visitId: visit!.id, userId: tech.id });
    }
    console.log('    + demo scheduled job');
  });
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
      await ensureDemoCustomers(existing.id, demo);
      await ensureDemoCatalogAndRequests(existing.id, emailFor(demo.key, 'dispatcher'));
      await ensureDemoQuote(existing.id);
      await ensureDemoJob(existing.id, emailFor(demo.key, 'technician'));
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
    await ensureDemoCustomers(organizationId, demo);
    await ensureDemoCatalogAndRequests(organizationId, emailFor(demo.key, 'dispatcher'));
    await ensureDemoQuote(organizationId);
    await ensureDemoJob(organizationId, emailFor(demo.key, 'technician'));
    for (const role of SYSTEM_ROLE_KEYS)
      console.log(`    ${role.padEnd(10)} ${emailFor(demo.key, role)}`);
  }
  console.log(`Demo password for every demo user: ${DEMO_PASSWORD}`);
} finally {
  await database.close();
}
