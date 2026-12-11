import type pg from 'pg';

export interface TableFacts {
  rows: number;
  rowSecurity: boolean;
  policies: number;
  triggers: number;
}

/**
 * What a restore must bring back for the application to work and stay safe (GA gate, PRD §17.3):
 * the migrations applied, every table's rows, its row-level security and policies, its guard
 * triggers, and what the runtime roles may do. Row counts are exact; the check is for drills
 * and small databases, not a live comparison.
 */
export interface DatabaseSnapshot {
  migrations: number;
  latestMigration: string | null;
  tables: Record<string, TableFacts>;
  grants: string[];
}

const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;

export async function snapshotDatabase(client: pg.Client): Promise<DatabaseSnapshot> {
  const migrations = await client.query<{ n: number; latest: string | null }>(
    `select count(*)::int as n, max(hash) filter (where created_at = (select max(created_at)
       from drizzle.__drizzle_migrations)) as latest from drizzle.__drizzle_migrations`,
  );
  const tables = await client.query<{
    name: string;
    rls: boolean;
    policies: number;
    triggers: number;
  }>(
    `select c.relname as name, c.relrowsecurity as rls,
       (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies,
       (select count(*)::int from pg_trigger t where t.tgrelid = c.oid and not t.tgisinternal) as triggers
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p') order by c.relname`,
  );
  const facts: Record<string, TableFacts> = {};
  for (const t of tables.rows) {
    const count = await client.query<{ n: number }>(
      `select count(*)::int as n from public.${ident(t.name)}`,
    );
    facts[t.name] = {
      rows: count.rows[0]!.n,
      rowSecurity: t.rls,
      policies: t.policies,
      triggers: t.triggers,
    };
  }
  const grants = await client.query<{ grant: string }>(
    `select grantee || ' ' || privilege_type || ' ' || table_name as grant
       from information_schema.role_table_grants
      where table_schema = 'public' and grantee in ('fsm_app', 'fsm_worker')
      order by 1`,
  );
  return {
    migrations: migrations.rows[0]!.n,
    latestMigration: migrations.rows[0]!.latest,
    tables: facts,
    grants: grants.rows.map((r) => r.grant),
  };
}

/** Every way the restored database differs from the source; empty when the restore is good. */
export function compareSnapshots(source: DatabaseSnapshot, restored: DatabaseSnapshot): string[] {
  const problems: string[] = [];
  if (
    source.migrations !== restored.migrations ||
    source.latestMigration !== restored.latestMigration
  ) {
    problems.push(
      `migrations: ${source.migrations} applied in the source, ${restored.migrations} in the restore`,
    );
  }
  const names = new Set([...Object.keys(source.tables), ...Object.keys(restored.tables)]);
  for (const name of [...names].sort()) {
    const a = source.tables[name];
    const b = restored.tables[name];
    if (!a || !b) {
      problems.push(`${name}: ${a ? 'missing from the restore' : 'not in the source'}`);
      continue;
    }
    for (const key of ['rows', 'rowSecurity', 'policies', 'triggers'] as const) {
      if (a[key] !== b[key]) problems.push(`${name}.${key}: ${a[key]} → ${b[key]}`);
    }
  }
  const restoredGrants = new Set(restored.grants);
  const sourceGrants = new Set(source.grants);
  for (const g of source.grants) if (!restoredGrants.has(g)) problems.push(`grant lost: ${g}`);
  for (const g of restored.grants) if (!sourceGrants.has(g)) problems.push(`grant added: ${g}`);
  return problems;
}
