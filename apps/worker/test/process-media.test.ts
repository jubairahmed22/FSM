import { createHash } from 'node:crypto';
import pg from 'pg';
import { pino } from 'pino';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { v7 as uuidv7 } from 'uuid';
import { createDatabase, type DatabaseHandle } from '@fsm/database';
import { createMediaProcessor } from '../src/media/process-media.js';
import type { MediaStore } from '../src/media/storage.js';
import type { DomainEventJob } from '../src/queues.js';

const logger = pino({ level: 'silent' });
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** In-memory object store standing in for S3. */
function memoryStore() {
  const objects = new Map<string, Buffer>();
  const store: MediaStore = {
    hash: (key) => {
      const b = objects.get(key)!;
      return Promise.resolve({ sha256: sha(b), size: b.length });
    },
    read: (key) => Promise.resolve(objects.get(key)!),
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

describe('[VIS-005] media processing (C.10 pipeline)', () => {
  let database: DatabaseHandle;
  let sql: pg.Client;
  const orgId = uuidv7();
  const userId = uuidv7();
  let projectId: string;

  beforeAll(async () => {
    database = createDatabase({
      url: inject('databaseUrls').worker,
      applicationName: 'media-test',
    });
    sql = new pg.Client({ connectionString: inject('databaseUrls').migrator });
    await sql.connect();
    const roleId = uuidv7();
    const branchId = uuidv7();
    const customerId = uuidv7();
    projectId = uuidv7();
    await sql.query(
      `insert into organizations (id, name, display_name, slug, country_code, default_currency, timezone, locale)
       values ($1, 'Media Co', 'Media Co', $2, 'US', 'USD', 'UTC', 'en-US')`,
      [orgId, `media-${process.pid}-${Date.now()}`],
    );
    await sql.query(`insert into users (id, email, name) values ($1, $2, 'Uploader')`, [
      userId,
      `media-${Date.now()}@example.test`,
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
       values ($1, $2, $3, 'individual', 'Pat Media', 'Pat')`,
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

  async function asset(body: Buffer, contentType: string, kind: string, checksum = sha(body)) {
    const id = uuidv7();
    const key = `organizations/${orgId}/media/${id}/original`;
    await sql.query(
      `insert into media_assets (id, organization_id, project_id, kind, status, original_filename,
         object_key, content_type, size_bytes, checksum_sha256, uploaded_by_user_id, uploaded_at)
       values ($1, $2, $3, $4, 'processing', 'file', $5, $6, $7, $8, $9, now())`,
      [id, orgId, projectId, kind, key, contentType, body.length, checksum, userId],
    );
    return { id, key };
  }

  const event = (mediaId: string): DomainEventJob => ({
    eventId: uuidv7(),
    eventType: 'media.uploaded',
    schemaVersion: 1,
    organizationId: orgId,
    aggregateType: 'media',
    aggregateId: mediaId,
    occurredAt: new Date().toISOString(),
    payload: { mediaId },
  });

  const row = async (id: string) =>
    (
      await sql.query(
        `select status, failure_reason, width, height, checksum_sha256 from media_assets where id = $1`,
        [id],
      )
    ).rows[0];

  it('verifies the checksum, makes stripped WebP derivatives and keeps the original intact', async () => {
    // A 1200×800 JPEG carrying EXIF orientation 6 (rotate 90°) and GPS-bearing metadata.
    const original = await sharp({
      create: { width: 1200, height: 800, channels: 3, background: '#3a7' },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .withExifMerge({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '41/1 52/1 0/1' } })
      .toBuffer();
    const { objects, store } = memoryStore();
    const a = await asset(original, 'image/jpeg', 'photo');
    objects.set(a.key, original);
    const process = createMediaProcessor({ db: database.db, store });

    await process(event(a.id), logger);

    const r = await row(a.id);
    expect(r.status).toBe('ready');
    // Dimensions honour the orientation.
    expect([r.width, r.height]).toEqual([800, 1200]);
    const variants = (
      await sql.query(
        `select purpose, object_key, width, height, settings from media_variants where asset_id = $1 order by purpose`,
        [a.id],
      )
    ).rows;
    expect(variants.map((v) => v.purpose)).toEqual(['preview', 'thumbnail']);
    const thumb = variants.find((v) => v.purpose === 'thumbnail')!;
    expect(thumb.object_key).toBe(`organizations/${orgId}/media/${a.id}/thumbnail.webp`);
    expect(Math.max(thumb.width, thumb.height)).toBe(480);
    expect(thumb.settings).toMatchObject({ format: 'webp', metadata: 'stripped' });
    const thumbMeta = await sharp(objects.get(thumb.object_key)!).metadata();
    expect(thumbMeta.format).toBe('webp');
    expect(thumbMeta.exif).toBeUndefined();
    // The original object and its recorded checksum are unchanged (C.16).
    expect(sha(objects.get(a.key)!)).toBe(r.checksum_sha256);

    // A redelivered event is a no-op.
    await process(event(a.id), logger);
    expect((await row(a.id)).status).toBe('ready');
  });

  it('marks a checksum mismatch as failed and audits it', async () => {
    const body = Buffer.from('%PDF-1.7 tampered');
    const { objects, store } = memoryStore();
    const a = await asset(body, 'application/pdf', 'document', 'a'.repeat(64));
    objects.set(a.key, body);
    await createMediaProcessor({ db: database.db, store })(event(a.id), logger);
    const r = await row(a.id);
    expect(r).toMatchObject({ status: 'failed', failure_reason: 'checksum_mismatch' });
    const audit = await sql.query(
      `select actor_type from audit_events where entity_id = $1 and action = 'media.processing_failed'`,
      [a.id],
    );
    expect(audit.rows).toEqual([{ actor_type: 'system' }]);
  });

  it('accepts a verified video without derivatives', async () => {
    const body = Buffer.concat([
      Buffer.from([0, 0, 0, 0x18]),
      Buffer.from('ftypisom'),
      Buffer.alloc(64),
    ]);
    const { objects, store } = memoryStore();
    const a = await asset(body, 'video/mp4', 'video');
    objects.set(a.key, body);
    await createMediaProcessor({ db: database.db, store })(event(a.id), logger);
    expect((await row(a.id)).status).toBe('ready');
  });

  it('refuses to change a confirmed original (database trigger)', async () => {
    const body = Buffer.from('%PDF-1.4');
    const a = await asset(body, 'application/pdf', 'document');
    await expect(
      sql.query(`update media_assets set checksum_sha256 = $1 where id = $2`, [
        'b'.repeat(64),
        a.id,
      ]),
    ).rejects.toThrow(/immutable/);
    await expect(
      sql.query(`update media_assets set status = 'uploading' where id = $1`, [a.id]),
    ).rejects.toThrow(/immutable/);
  });
});
