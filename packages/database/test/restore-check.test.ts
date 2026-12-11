import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compareSnapshots, snapshotDatabase, type DatabaseSnapshot } from '../src/restore-check.js';
import { connectAs } from './helpers.js';

describe('[PRD 17.3] restore check', () => {
  let client: pg.Client;
  let snapshot: DatabaseSnapshot;

  beforeAll(async () => {
    client = await connectAs('migrator');
    snapshot = await snapshotDatabase(client);
  });
  afterAll(async () => {
    await client.end();
  });

  it('reads migrations, every table with its security, and the runtime grants', () => {
    expect(snapshot.migrations).toBeGreaterThanOrEqual(26);
    expect(snapshot.latestMigration).toEqual(expect.any(String));
    expect(snapshot.tables.quotes).toMatchObject({ rowSecurity: true, policies: 1 });
    expect(snapshot.tables.audit_events!.triggers).toBeGreaterThan(0);
    expect(snapshot.grants).toContain('fsm_app SELECT quotes');
    expect(snapshot.grants).not.toContain('fsm_app DELETE audit_events');
  });

  it('finds nothing to report between a database and itself', async () => {
    expect(compareSnapshots(snapshot, await snapshotDatabase(client))).toEqual([]);
  });

  it('reports lost rows, security, triggers, tables, grants and migrations', () => {
    const { audit_events: _dropped, quotes, ...rest } = snapshot.tables;
    const restored: DatabaseSnapshot = {
      migrations: snapshot.migrations - 1,
      latestMigration: 'older',
      tables: {
        ...rest,
        quotes: { ...quotes!, rows: quotes!.rows + 1, rowSecurity: false, policies: 0 },
      },
      grants: snapshot.grants.filter((g) => g !== 'fsm_app SELECT quotes'),
    };
    expect(compareSnapshots(snapshot, restored)).toEqual([
      `migrations: ${snapshot.migrations} applied in the source, ${snapshot.migrations - 1} in the restore`,
      'audit_events: missing from the restore',
      `quotes.rows: ${quotes!.rows} → ${quotes!.rows + 1}`,
      'quotes.rowSecurity: true → false',
      'quotes.policies: 1 → 0',
      'grant lost: fsm_app SELECT quotes',
    ]);
  });
});
