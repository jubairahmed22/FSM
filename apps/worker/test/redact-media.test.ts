import { createHash } from 'node:crypto';
import pg from 'pg';
import { pino } from 'pino';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { v7 as uuidv7 } from 'uuid';
import { createDatabase, type DatabaseHandle } from '@fsm/database';
import { createRedactionProcessor } from '../src/media/redact-media.js';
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

/** 400×300 black and white vertical stripes, 10 px wide: lots of detail everywhere. */
async function stripes() {
  const width = 400;
  const height = 300;
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      data.fill(Math.floor(x / 10) % 2 ? 255 : 0, (y * width + x) * 3, (y * width + x) * 3 + 3);
  return sharp(data, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
}

/** Standard deviation of the grey values in a box of a decoded image. */
async function spread(
  image: Buffer,
  box: { left: number; top: number; width: number; height: number },
) {
  const { data } = await sharp(image)
    .extract(box)
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const values = [...data];
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length);
}

describe('[VIS-009] redacted export derivatives (C.5.3, C.10)', () => {
  let database: DatabaseHandle;
  let sql: pg.Client;
  const orgId = uuidv7();
  const userId = uuidv7();
  let projectId: string;

  beforeAll(async () => {
    database = createDatabase({
      url: inject('databaseUrls').worker,
      applicationName: 'redact-test',
    });
    sql = new pg.Client({ connectionString: inject('databaseUrls').migrator });
    await sql.connect();
    const roleId = uuidv7();
    const branchId = uuidv7();
    const customerId = uuidv7();
    projectId = uuidv7();
    await sql.query(
      `insert into organizations (id, name, display_name, slug, country_code, default_currency, timezone, locale)
       values ($1, 'Blur Co', 'Blur Co', $2, 'US', 'USD', 'UTC', 'en-US')`,
      [orgId, `blur-${process.pid}-${Date.now()}`],
    );
    await sql.query(`insert into users (id, email, name) values ($1, $2, 'Marker')`, [
      userId,
      `blur-${Date.now()}@example.test`,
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
       values ($1, $2, $3, 'individual', 'Pat Blur', 'Pat')`,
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

  /** A ready photo with markup revision 1 holding one blur area, awaiting its derivative. */
  async function marked(body: Buffer, region = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 }) {
    const id = uuidv7();
    const key = `organizations/${orgId}/media/${id}/original`;
    await sql.query(
      `insert into media_assets (id, organization_id, project_id, kind, status, original_filename,
         object_key, content_type, size_bytes, checksum_sha256, uploaded_by_user_id, uploaded_at)
       values ($1, $2, $3, 'photo', 'processing', 'yard.png', $4, 'image/png', $5, $6, $7, now())`,
      [id, orgId, projectId, key, body.length, sha(body), userId],
    );
    await sql.query(`update media_assets set status = 'ready' where id = $1`, [id]);
    await sql.query(
      `insert into media_annotation_revisions (id, organization_id, asset_id, revision, objects, author_user_id)
       values (gen_random_uuid(), $1, $2, 1, $3, $4)`,
      [orgId, id, JSON.stringify([{ type: 'blur', ...region }]), userId],
    );
    await sql.query(
      `insert into media_redactions (id, organization_id, asset_id, revision, regions, object_key)
       values (gen_random_uuid(), $1, $2, 1, $3, $4)`,
      [orgId, id, JSON.stringify([region]), `organizations/${orgId}/media/${id}/redacted-r1.webp`],
    );
    return { id, key };
  }

  const event = (mediaId: string): DomainEventJob => ({
    eventId: uuidv7(),
    eventType: 'media.redaction_requested',
    schemaVersion: 1,
    organizationId: orgId,
    aggregateType: 'media',
    aggregateId: mediaId,
    occurredAt: new Date().toISOString(),
    payload: { mediaId, revision: 1 },
  });

  const redaction = async (id: string) =>
    (
      await sql.query(
        `select status, object_key, width, height, size_bytes, settings, failure_reason
         from media_redactions where asset_id = $1`,
        [id],
      )
    ).rows[0];

  it('destroys the blur area in a separate derivative and leaves the original untouched', async () => {
    const original = await stripes();
    const { objects, store } = memoryStore();
    const a = await marked(original);
    objects.set(a.key, original);
    const process = createRedactionProcessor({ db: database.db, store });

    await process(event(a.id), logger);

    const r = await redaction(a.id);
    expect(r).toMatchObject({ status: 'ready', width: 400, height: 300, failure_reason: null });
    expect(r.settings).toMatchObject({ format: 'webp', source: 'original', metadata: 'stripped' });
    const copy = objects.get(r.object_key)!;
    expect(Number(r.size_bytes)).toBe(copy.length);
    expect((await sharp(copy).metadata()).format).toBe('webp');
    // Inside the area the stripes are gone; outside they remain.
    expect(await spread(copy, { left: 120, top: 95, width: 160, height: 110 })).toBeLessThan(25);
    expect(await spread(copy, { left: 0, top: 0, width: 80, height: 60 })).toBeGreaterThan(100);
    // The original is the same bytes as uploaded (C.16).
    expect(objects.get(a.key)!.equals(original)).toBe(true);

    // A redelivered event changes nothing, and a made copy cannot be swapped (database guard).
    await process(event(a.id), logger);
    expect((await redaction(a.id)).status).toBe('ready');
    await expect(
      sql.query(`update media_redactions set status = 'pending' where asset_id = $1`, [a.id]),
    ).rejects.toThrow(/already ready/);
    await expect(
      sql.query(`update media_redactions set object_key = object_key || 'x' where asset_id = $1`, [
        a.id,
      ]),
    ).rejects.toThrow(/cannot be changed/);
  });

  it('records an unreadable photo as failed and audits it', async () => {
    const body = Buffer.from('not an image');
    const { objects, store } = memoryStore();
    const a = await marked(body);
    objects.set(a.key, body);
    await createRedactionProcessor({ db: database.db, store })(event(a.id), logger);
    expect(await redaction(a.id)).toMatchObject({
      status: 'failed',
      failure_reason: 'unreadable_image',
    });
    expect([...objects.keys()]).toEqual([a.key]);
    const audit = await sql.query(
      `select actor_type from audit_events where entity_id = $1 and action = 'media.redaction_failed'`,
      [a.id],
    );
    expect(audit.rows).toEqual([{ actor_type: 'system' }]);
  });
});
