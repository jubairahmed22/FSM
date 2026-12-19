import pg from 'pg';
import type { TestProject } from 'vitest/node';
import { AUDIT_ACTION_LABELS } from '@fsm/domain';
import { createTestDatabase, type TestDatabaseUrls } from '@fsm/database/testing';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrls: TestDatabaseUrls;
  }
}

export default async function setup(project: TestProject) {
  const urls = await createTestDatabase('fsm_test_api');
  project.provide('databaseUrls', urls);
  // After the run: every action the tests audited must have readable wording, or the audit
  // log and timelines would show raw codes (packages/domain/src/audit-labels.ts).
  return async () => {
    const client = new pg.Client({ connectionString: urls.migrator });
    await client.connect();
    try {
      const { rows } = await client.query<{ action: string }>(
        'select distinct action from audit_events order by action',
      );
      const missing = rows.map((r) => r.action).filter((a) => !(a in AUDIT_ACTION_LABELS));
      if (missing.length) {
        throw new Error(
          `Audited actions without wording in AUDIT_ACTION_LABELS: ${missing.join(', ')}`,
        );
      }
    } finally {
      await client.end();
    }
  };
}
