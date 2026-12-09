import { runMigrations } from '../migrate.js';

const LOCAL_DEFAULT = 'postgres://fsm_migrator:fsm_migrator_dev@localhost:5432/fsm';
const url =
  process.env.MIGRATION_DATABASE_URL ??
  (process.env.NODE_ENV === 'production' ? undefined : LOCAL_DEFAULT);

if (!url) {
  process.stderr.write('MIGRATION_DATABASE_URL is required in production\n');
  process.exit(1);
}

await runMigrations(url);
process.stdout.write(`Migrations applied to ${new URL(url).pathname.slice(1)}\n`);
