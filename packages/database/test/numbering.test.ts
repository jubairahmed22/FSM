import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { v7 as uuidv7 } from 'uuid';
import type { DatabaseHandle } from '../src/client.js';
import { allocateDocumentNumber, formatDocumentNumber } from '../src/numbering.js';
import { withTenant } from '../src/tenant.js';
import { appDatabase, connectAs, setContext, sqlState, unique } from './helpers.js';

describe('[NUM-01] organization-scoped document numbers', () => {
  let handle: DatabaseHandle;
  let app: pg.Client;
  let orgId: string;

  beforeAll(async () => {
    handle = appDatabase();
    app = await connectAs('app');
    orgId = uuidv7();
    await setContext(app, orgId);
    await app.query(
      `insert into organizations (id, name, display_name, slug, country_code, default_currency, timezone, locale)
       values ($1, 'Numbers Co', 'Numbers Co', $2, 'GB', 'GBP', 'Europe/London', 'en-GB')`,
      [orgId, unique('numbers').toLowerCase()],
    );
    await app.query(
      `insert into document_sequences (organization_id, document_type, prefix)
       values ($1, 'invoice', 'INV-'), ($1, 'quote', 'Q-')`,
      [orgId],
    );
  });

  afterAll(async () => {
    await app.end();
    await handle.close();
  });

  const allocate = (type: 'invoice' | 'quote') =>
    withTenant(handle.db, { organizationId: orgId }, (tx) =>
      allocateDocumentNumber(tx, orgId, type),
    );

  it('formats with zero padding and grows past it', () => {
    expect(formatDocumentNumber('INV-', 42, 4)).toBe('INV-0042');
    expect(formatDocumentNumber('J', 12345, 4)).toBe('J12345');
  });

  it('allocates consecutive numbers per type', async () => {
    expect(await allocate('invoice')).toBe('INV-0001');
    expect(await allocate('invoice')).toBe('INV-0002');
    expect(await allocate('quote')).toBe('Q-0001');
  });

  it('never hands out the same number twice under concurrency', async () => {
    const numbers = await Promise.all(Array.from({ length: 20 }, () => allocate('quote')));
    expect(new Set(numbers).size).toBe(20);
  });

  it('returns the number when the transaction rolls back', async () => {
    const before = await allocate('invoice');
    await expect(
      withTenant(handle.db, { organizationId: orgId }, async (tx) => {
        await allocateDocumentNumber(tx, orgId, 'invoice');
        throw new Error('abort');
      }),
    ).rejects.toThrow('abort');
    const after = await allocate('invoice');
    expect(Number(after.slice(4))).toBe(Number(before.slice(4)) + 1);
  });

  it('rejects unsafe prefixes', async () => {
    expect(
      await sqlState(
        app.query(`update document_sequences set prefix = 'a b' where organization_id = $1`, [
          orgId,
        ]),
      ),
    ).toBe('23514');
  });

  it('cannot allocate from another organization', async () => {
    const otherOrg = uuidv7();
    await expect(
      withTenant(handle.db, { organizationId: otherOrg }, (tx) =>
        allocateDocumentNumber(tx, orgId, 'invoice'),
      ),
    ).rejects.toThrow(/No invoice sequence/);
  });
});
