import pg from 'pg';
import { compareSnapshots, snapshotDatabase } from '../restore-check.js';

/**
 * Compares a restored database with its source (see docs/runbooks/backup-restore.md).
 * Usage: node dist/scripts/restore-check.js <source-url> <restored-url>
 * Both URLs need a role that can read every table, such as the migrator.
 */
const [sourceUrl, restoredUrl] = process.argv.slice(2);
if (!sourceUrl || !restoredUrl) {
  process.stderr.write('Usage: restore-check <source-url> <restored-url>\n');
  process.exit(2);
}

async function snapshot(url: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await snapshotDatabase(client);
  } finally {
    await client.end();
  }
}

const [source, restored] = await Promise.all([snapshot(sourceUrl), snapshot(restoredUrl)]);
const problems = compareSnapshots(source, restored);
const tables = Object.keys(source.tables).length;
const rows = Object.values(source.tables).reduce((n, t) => n + t.rows, 0);
if (problems.length === 0) {
  process.stdout.write(
    `Restore matches: ${source.migrations} migrations, ${tables} tables, ${rows} rows, ` +
      `${source.grants.length} runtime grants.\n`,
  );
} else {
  process.stdout.write(`Restore differs in ${problems.length} ways:\n- ${problems.join('\n- ')}\n`);
  process.exit(1);
}
