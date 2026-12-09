import { defineConfig } from 'drizzle-kit';

// `drizzle-kit generate` only diffs the TypeScript schema against migrations/meta; it never
// connects to a database. Generated SQL must be reviewed before commit (PRD 10.4).
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema/index.ts',
  out: './migrations',
  casing: 'snake_case',
  strict: true,
});
