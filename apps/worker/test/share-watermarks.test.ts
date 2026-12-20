import { createHash, randomBytes } from 'node:crypto';
import pg from 'pg';
import { pino } from 'pino';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { v7 as uuidv7 } from 'uuid';
import { createDatabase, type DatabaseHandle } from '@fsm/database';
import {
  createShareWatermarkProcessor,
  createShareWatermarkRemover,
} from '../src/media/share-watermarks.js';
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

const solid = (width: number, height: number, v: number, format: 'webp' | 'png' = 'webp') => {
  const image = sharp({ create: { width, height, channels: 3, background: { r: v, g: v, b: v } } });
  return (format === 'png' ? image.png() : image.webp()).toBuffer();
};

/** Mean grey value of a box of a decoded image. */
async function mean(
  image: Buffer,
  box: { left: number; top: number; width: number; height: number },
) {
  const { data } = await sharp(image)
    .extract(box)
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return [...data].reduce((a, b) => a + b, 0) / data.length;
}

describe('[VIS-010] watermarked gallery copies', () => {
  let database: DatabaseHandle;
  let sql: pg.Client;
  const orgId = uuidv7();
  const userId = uuidv7();
  let projectId: string;
  const logoKey = `organizations/${orgId}/branding/logo.png`;

  beforeAll(async () => {
    database = createDatabase({
      url: inject('databaseUrls').worker,
      applicationName: 'share-wm-test',
    });
    sql = new pg.Client({ connectionString: inject('databaseUrls').migrator });
    await sql.connect();
    const roleId = uuidv7();
    const branchId = uuidv7();
    const customerId = uuidv7();
    projectId = uuidv7();
    await sql.query(
      `insert into organizations (id, name, display_name, slug, country_code, default_currency, timezone, locale)
       values ($1, 'Mark Co', 'Mark Co', $2, 'US', 'USD', 'UTC', 'en-US')`,
      [orgId, `mark-${process.pid}-${Date.now()}`],
    );
    await sql.query(`insert into users (id, email, name) values ($1, $2, 'Sharer')`, [
      userId,
      `mark-${Date.now()}@example.test`,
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

  async function gallery(assetIds: string[]) {
    const linkId = uuidv7();
    await sql.query(
      `insert into share_links (id, organization_id, project_id, kind, title, token_hash, expires_at,
         created_by_user_id, watermark)
       values ($1, $2, $3, 'gallery', 'Walls', $4, now() + interval '7 days', $5, $6)`,
      [
        linkId,
        orgId,
        projectId,
        sha(randomBytes(16)),
        userId,
        JSON.stringify({
          position: 'bottom_right',
          scalePercent: 20,
          opacityPercent: 100,
          logoKey,
          profileVersion: 1,
        }),
      ],
    );
    for (const [position, assetId] of assetIds.entries()) {
      await sql.query(
        `insert into share_link_media (organization_id, link_id, position, asset_id) values ($1, $2, $3, $4)`,
        [orgId, linkId, position, assetId],
      );
      await sql.query(
        `insert into share_link_watermarks (organization_id, link_id, asset_id, object_key) values ($1, $2, $3, $4)`,
        [orgId, linkId, assetId, `organizations/${orgId}/shares/${linkId}/${assetId}.jpg`],
      );
    }
    return linkId;
  }

  const event = (linkId: string): DomainEventJob => ({
    eventId: uuidv7(),
    eventType: 'share_link.watermark_requested',
    schemaVersion: 1,
    organizationId: orgId,
    aggregateType: 'share_link',
    aggregateId: linkId,
    occurredAt: new Date().toISOString(),
    payload: { linkId },
  });

  const rows = async (linkId: string) =>
    (
      await sql.query(
        `select asset_id, status, object_key, width, height, size_bytes, failure_reason
         from share_link_watermarks where link_id = $1`,
        [linkId],
      )
    ).rows;

  it('draws the frozen logo on each preview, leaves sources untouched and records failures', async () => {
    const { objects, store } = memoryStore();
    objects.set(logoKey, await solid(100, 50, 0, 'png'));
    const white = await solid(400, 300, 255);
    const good = await photo(objects, white);
    const missing = await photo(objects, null);
    const linkId = await gallery([good, missing]);
    const process = createShareWatermarkProcessor({ db: database.db, store });

    await process(event(linkId), logger);

    const result = await rows(linkId);
    const made = result.find((r) => r.asset_id === good)!;
    expect(made).toMatchObject({ status: 'ready', width: 400, height: 300, failure_reason: null });
    const copy = objects.get(made.object_key)!;
    expect(Number(made.size_bytes)).toBe(copy.length);
    expect((await sharp(copy).metadata()).format).toBe('jpeg');
    // The logo sits bottom right; the opposite corner is still white.
    expect(await mean(copy, { left: 340, top: 270, width: 20, height: 10 })).toBeLessThan(60);
    expect(await mean(copy, { left: 0, top: 0, width: 40, height: 40 })).toBeGreaterThan(240);
    expect(objects.get(`organizations/${orgId}/media/${good}/preview`)!.equals(white)).toBe(true);

    expect(result.find((r) => r.asset_id === missing)).toMatchObject({
      status: 'failed',
      failure_reason: 'source_missing',
    });
    const audit = await sql.query(
      `select metadata from audit_events where entity_id = $1 and action = 'share_link.watermark_failed'`,
      [linkId],
    );
    expect(audit.rows[0].metadata).toMatchObject({ failed: 1, of: 2 });

    // A redelivered event changes nothing.
    const before = objects.get(made.object_key);
    await process(event(linkId), logger);
    expect(objects.get(made.object_key)).toBe(before);
    expect((await rows(linkId)).map((r) => r.status).sort()).toEqual(['failed', 'ready']);
  });

  it('fails every copy when the frozen logo cannot be read', async () => {
    const { objects, store } = memoryStore();
    const id = await photo(objects, await solid(400, 300, 255));
    const linkId = await gallery([id]);
    await createShareWatermarkProcessor({ db: database.db, store })(event(linkId), logger);
    expect(await rows(linkId)).toMatchObject([
      { status: 'failed', failure_reason: 'logo_unreadable' },
    ]);
  });

  const revoke = (linkId: string) =>
    sql.query(
      `update share_links set revoked_at = now(), revoked_by_user_id = $2,
         watermarks_removal_requested_at = now() where id = $1`,
      [linkId, userId],
    );

  it('deletes the stored copies of a turned-off link and marks them removed, idempotently', async () => {
    const { objects, store } = memoryStore();
    objects.set(logoKey, await solid(100, 50, 0, 'png'));
    const a = await photo(objects, await solid(400, 300, 255));
    const b = await photo(objects, await solid(400, 300, 255));
    const linkId = await gallery([a, b]);
    await createShareWatermarkProcessor({ db: database.db, store })(event(linkId), logger);
    const made = await rows(linkId);
    expect(made.map((r) => r.status)).toEqual(['ready', 'ready']);
    for (const r of made) expect(objects.has(r.object_key)).toBe(true);

    await revoke(linkId);
    const remove = createShareWatermarkRemover({ db: database.db, store });
    await remove(event(linkId), logger);
    const after = await rows(linkId);
    expect(after.map((r) => r.status)).toEqual(['removed', 'removed']);
    for (const r of after) expect(objects.has(r.object_key)).toBe(false);
    // The previews the copies were made from stay.
    expect(objects.has(`organizations/${orgId}/media/${a}/preview`)).toBe(true);
    await remove(event(linkId), logger);
    expect((await rows(linkId)).map((r) => r.status)).toEqual(['removed', 'removed']);
  });

  it('makes no copies for a link that is already off, and drops a copy finished after removal', async () => {
    const { objects, store } = memoryStore();
    objects.set(logoKey, await solid(100, 50, 0, 'png'));
    const off = await gallery([await photo(objects, await solid(400, 300, 255))]);
    await revoke(off);
    await createShareWatermarkProcessor({ db: database.db, store })(event(off), logger);
    const [skipped] = await rows(off);
    expect(skipped!.status).toBe('pending');
    expect(objects.has(skipped!.object_key)).toBe(false);

    // The link is turned off and its rows removed while the copy is being written.
    const racing = await gallery([await photo(objects, await solid(400, 300, 255))]);
    const raceStore: MediaStore = {
      ...store,
      write: async (key, body, type) => {
        await store.write(key, body, type);
        await revoke(racing);
        await createShareWatermarkRemover({ db: database.db, store })(event(racing), logger);
      },
    };
    await createShareWatermarkProcessor({ db: database.db, store: raceStore })(
      event(racing),
      logger,
    );
    const [raced] = await rows(racing);
    expect(raced!.status).toBe('removed');
    expect(objects.has(raced!.object_key)).toBe(false);
  });
});
