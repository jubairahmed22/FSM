/**
 * --write  regenerate packages/contracts/openapi.json (run by `build`)
 * --check  fail if the committed openapi.json differs from the contracts (run in CI)
 */
import { readFile, writeFile } from 'node:fs/promises';
import { buildOpenApiDocument } from '../openapi.js';
import { ROUTES } from '../routes.js';

const target = new URL('../../openapi.json', import.meta.url);
const generated = `${JSON.stringify(buildOpenApiDocument(ROUTES), null, 2)}\n`;

if (process.argv.includes('--check')) {
  const committed = await readFile(target, 'utf8').catch(() => '');
  if (committed !== generated) {
    process.stderr.write(
      'packages/contracts/openapi.json is out of date. Run `pnpm --filter @fsm/contracts build` and commit it.\n',
    );
    process.exit(1);
  }
  process.stdout.write('openapi.json matches the route contracts\n');
} else {
  await writeFile(target, generated);
}
