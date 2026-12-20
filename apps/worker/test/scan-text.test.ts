import { createHash } from 'node:crypto';
import pg from 'pg';
import { pino } from 'pino';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { v7 as uuidv7 } from 'uuid';
import { createDatabase, type DatabaseHandle } from '@fsm/database';
import { createTesseractRecognizer, type TextRecognizer } from '../src/media/ocr.js';
import { createTextScanProcessor } from '../src/media/scan-text.js';
import type { MediaStore } from '../src/media/storage.js';
import type { DomainEventJob } from '../src/queues.js';

const logger = pino({ level: 'silent' });
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

function memoryStore() {
  const objects = new Map<string, Buffer>();
  const store: MediaStore = {
    hash: (key) => {
      const b = objects.get(key)!;
      return Promise.resolve({ sha256: sha(b), size: b.length });
    },
    read: (key) => {
      const b = objects.get(key);
      return b ? Promise.resolve(b) : Promise.reject(new Error('NoSuchKey'));
    },
    write: (key, body) => {
      objects.set(key, body);
      return Promise.resolve();
    },
    remove: (key) => {
      objects.delete(key);
      return Promise.resolve();
    },
  };
  return { objects, store };
}

describe('[VIS-008] text scanning', () => {
  let database: DatabaseHandle;
  let sql: pg.Client;
  const orgId = uuidv7();
  const userId = uuidv7();
  let projectId: string;

  beforeAll(async () => {
    database = createDatabase({
      url: inject('databaseUrls').worker,
      applicationName: 'scan-text-test',
    });
    sql = new pg.Client({ connectionString: inject('databaseUrls').migrator });
    await sql.connect();
    const roleId = uuidv7();
    const branchId = uuidv7();
    const customerId = uuidv7();
    projectId = uuidv7();
    await sql.query(
      `insert into organizations (id, name, display_name, slug, country_code, default_currency, timezone, locale)
       values ($1, 'Scan Co', 'Scan Co', $2, 'US', 'USD', 'UTC', 'en-US')`,
      [orgId, `scan-${process.pid}-${Date.now()}`],
    );
    await sql.query(`insert into users (id, email, name) values ($1, $2, 'Sharer')`, [
      userId,
      `scan-${Date.now()}@example.test`,
    ]);
    await sql.query(`insert into roles (id, organization_id, name) values ($1, $2, 'Owner')`, [
      roleId,
      orgId,
    ]);
    await sql.query(
      `insert into branches (id, organization_id, name, timezone) values ($1, $2, 'Main', 'UTC')`,
      [branchId, orgId],
    );
    await sql.query(
      `insert into memberships (id, organization_id, user_id, role_id) values ($1, $2, $3, $4)`,
      [uuidv7(), orgId, userId, roleId],
    );
    await sql.query(
      `insert into customers (id, organization_id, branch_id, customer_type, display_name, first_name)
       values ($1, $2, $3, 'individual', 'Pat Mark', 'Pat')`,
      [customerId, orgId, branchId],
    );
    await sql.query(
      `insert into work_projects (id, organization_id, name, customer_id, timezone)
       values ($1, $2, 'Site record', $3, 'UTC')`,
      [projectId, orgId, customerId],
    );
  });

  afterAll(async () => {
    await sql.end();
    await database.close();
  });

  /** A ready photo with a stored preview; returns its id and preview key. */
  async function photo(objects: Map<string, Buffer>, preview: Buffer | null) {
    const id = uuidv7();
    await sql.query(
      `insert into media_assets (id, organization_id, project_id, kind, status, original_filename,
         object_key, content_type, size_bytes, checksum_sha256, uploaded_by_user_id, uploaded_at)
       values ($1, $2, $3, 'photo', 'processing', 'wall.png', $4, 'image/png', 10, $5, $6, now())`,
      [
        id,
        orgId,
        projectId,
        `organizations/${orgId}/media/${id}/original`,
        sha(Buffer.from(id)),
        userId,
      ],
    );
    await sql.query(
      `update media_assets set status = 'ready', width = 400, height = 300 where id = $1`,
      [id],
    );
    const key = `organizations/${orgId}/media/${id}/preview`;
    await sql.query(
      `insert into media_variants (id, organization_id, asset_id, purpose, object_key, content_type, width, height, size_bytes)
       values (gen_random_uuid(), $1, $2, 'preview', $3, 'image/webp', 400, 300, 10)`,
      [orgId, id, key],
    );
    if (preview) objects.set(key, preview);
    return id;
  }

  async function requestScan(assetId: string, attempt = 1) {
    await sql.query(
      `insert into media_text_scans (id, organization_id, asset_id, attempt, requested_by_user_id)
       values ($1, $2, $3, $4, $5)`,
      [uuidv7(), orgId, assetId, attempt, userId],
    );
  }
  const event = (mediaId: string, attempt = 1): DomainEventJob => ({
    eventId: uuidv7(),
    eventType: 'media.text_scan_requested',
    schemaVersion: 1,
    organizationId: orgId,
    aggregateType: 'media',
    aggregateId: mediaId,
    payload: { mediaId, attempt },
    occurredAt: new Date().toISOString(),
  });
  const scanOf = async (assetId: string) =>
    (await sql.query(`select * from media_text_scans where asset_id = $1`, [assetId])).rows[0];

  it('reads a rating plate offline and ignores a stale attempt', { timeout: 60_000 }, async () => {
    const { objects, store } = memoryStore();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200">
      <rect width="100%" height="100%" fill="white"/>
      <text x="20" y="80" font-size="40" font-family="DejaVu Sans, sans-serif">MODEL: XR-2000</text>
      <text x="20" y="150" font-size="40" font-family="DejaVu Sans, sans-serif">S/N: AB12345678</text>
    </svg>`;
    const id = await photo(objects, await sharp(Buffer.from(svg)).webp().toBuffer());
    await requestScan(id);
    const recognizer = createTesseractRecognizer();
    try {
      const process = createTextScanProcessor({ db: database.db, store, recognizer });
      await process(event(id, 2), logger);
      expect((await scanOf(id)).status).toBe('pending');
      await process(event(id), logger);
    } finally {
      await recognizer.close();
    }
    const scan = await scanOf(id);
    expect(scan.status).toBe('ready');
    expect(scan.text).toContain('XR-2000');
    expect(scan.text).toContain('AB12345678');
    expect(scan.raw_text).toBe(scan.text);
    expect(scan.engine).toMatch(/^tesseract\.js /);
    expect(scan.confidence).toBeGreaterThan(50);
    expect(scan.version).toBe(2);
  });

  it('records why a photo could not be read', async () => {
    const { objects, store } = memoryStore();
    const broken: TextRecognizer = {
      engine: 'test',
      recognize: () => Promise.reject(new Error('bad image')),
      close: () => Promise.resolve(),
    };
    const process = createTextScanProcessor({ db: database.db, store, recognizer: broken });
    const missing = await photo(objects, null);
    await requestScan(missing);
    await process(event(missing), logger);
    expect(await scanOf(missing)).toMatchObject({
      status: 'failed',
      failure_reason: 'source_missing',
    });

    const unreadable = await photo(objects, Buffer.from('not an image'));
    await requestScan(unreadable);
    await process(event(unreadable), logger);
    expect(await scanOf(unreadable)).toMatchObject({
      status: 'failed',
      failure_reason: 'unreadable_image',
      text: null,
    });
  });
});
