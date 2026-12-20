import { createHash } from 'node:crypto';
import pg from 'pg';
import { pino } from 'pino';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { v7 as uuidv7 } from 'uuid';
import { createDatabase, type DatabaseHandle } from '@fsm/database';
import { drawWatermark } from '../src/media/watermark.js';
import { createReportRenderer, reportPdfKey } from '../src/reports/render-report.js';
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

describe('[VIS-021] report PDF rendering', () => {
  let database: DatabaseHandle;
  let sql: pg.Client;
  const orgId = uuidv7();
  const userId = uuidv7();
  let projectId: string;

  beforeAll(async () => {
    database = createDatabase({
      url: inject('databaseUrls').worker,
      applicationName: 'report-render-test',
    });
    sql = new pg.Client({ connectionString: inject('databaseUrls').migrator });
    await sql.connect();
    const roleId = uuidv7();
    const branchId = uuidv7();
    const customerId = uuidv7();
    projectId = uuidv7();
    await sql.query(
      `insert into organizations (id, name, display_name, slug, country_code, default_currency, timezone, locale)
       values ($1, 'Report Co', 'Report Co', $2, 'US', 'USD', 'UTC', 'en-US')`,
      [orgId, `report-${process.pid}-${Date.now()}`],
    );
    await sql.query(`insert into users (id, email, name) values ($1, $2, 'Uploader')`, [
      userId,
      `report-${Date.now()}@example.test`,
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

  const photo = (mediaId: string, imageKey: string | null, annotations: unknown[] = []) => ({
    mediaId,
    imageKey,
    width: 1600,
    height: 1200,
    capturedAt: '2026-11-02T15:30:00.000Z',
    annotations,
  });

  async function revision(
    items: unknown[],
    logoKey: string | null = null,
    extra: Record<string, unknown> = {},
  ) {
    const reportId = uuidv7();
    const revisionId = uuidv7();
    await sql.query(
      `insert into project_reports (id, organization_id, project_id, template, title, created_by_user_id)
       values ($1, $2, $3, 'completion', 'Kitchen remodel', $4)`,
      [reportId, orgId, projectId, userId],
    );
    const content = {
      template: 'completion',
      title: 'Kitchen remodel — completion',
      summary: 'All cabinets installed; the counter seam was sealed and cleaned.',
      generatedOn: '2026-11-03',
      locale: 'en-US',
      timezone: 'America/New_York',
      revision: 1,
      preparedBy: 'Uploader',
      business: {
        name: 'Report Co',
        address: { line1: '1 Main St', city: 'Springfield', region: 'IL', postalCode: '62701' },
        email: 'office@example.test',
        phone: null,
        logoKey,
      },
      customer: { name: 'Pat Media', location: '9 Elm St, Springfield' },
      job: { number: 'J-0001', title: 'Kitchen remodel' },
      items,
      ...extra,
    };
    await sql.query(
      `insert into report_revisions (id, organization_id, report_id, revision, content, created_by_user_id)
       values ($1, $2, $3, 1, $4, $5)`,
      [revisionId, orgId, reportId, JSON.stringify(content), userId],
    );
    return { reportId, revisionId };
  }

  const event = (revisionId: string): DomainEventJob => ({
    eventId: uuidv7(),
    eventType: 'report.render_requested',
    schemaVersion: 1,
    organizationId: orgId,
    aggregateType: 'report',
    aggregateId: revisionId,
    occurredAt: new Date().toISOString(),
    payload: { revisionId },
  });

  const row = async (id: string) =>
    (
      await sql.query(
        `select pdf_status, pdf_key, pdf_sha256, pdf_size_bytes, pdf_failure from report_revisions where id = $1`,
        [id],
      )
    ).rows[0];

  const webp = (color: string) =>
    sharp({ create: { width: 1600, height: 1200, channels: 3, background: color } })
      .webp()
      .toBuffer();

  it('renders photos, pairs and markup to a PDF and records it once', async () => {
    const { objects, store } = memoryStore();
    const [a, b, c] = [uuidv7(), uuidv7(), uuidv7()];
    for (const [id, color] of [
      [a, '#3a7'],
      [b, '#a73'],
      [c, '#37a'],
    ] as const) {
      objects.set(`preview/${id}`, await webp(color));
    }
    objects.set(
      'logo',
      await sharp({ create: { width: 300, height: 100, channels: 4, background: '#123' } })
        .png()
        .toBuffer(),
    );
    const markup = [
      {
        type: 'arrow',
        from: { x: 0.1, y: 0.1 },
        to: { x: 0.5, y: 0.5 },
        color: 'red',
        stroke: 'medium',
      },
      {
        type: 'rectangle',
        x: 0.2,
        y: 0.2,
        width: 0.3,
        height: 0.2,
        color: 'yellow',
        stroke: 'thin',
      },
      { type: 'ellipse', x: 0.5, y: 0.5, width: 0.2, height: 0.2, color: 'blue', stroke: 'thick' },
      {
        type: 'pen',
        points: [
          { x: 0.1, y: 0.9 },
          { x: 0.2, y: 0.8 },
          { x: 0.3, y: 0.85 },
        ],
        color: 'green',
        stroke: 'thin',
      },
      {
        type: 'highlighter',
        points: [
          { x: 0.6, y: 0.1 },
          { x: 0.9, y: 0.1 },
        ],
        color: 'yellow',
        stroke: 'medium',
      },
      { type: 'text', at: { x: 0.6, y: 0.6 }, text: 'Seam sealed', color: 'white' },
      { type: 'marker', at: { x: 0.8, y: 0.3 }, number: 2, color: 'red' },
    ];
    const items = [
      { kind: 'photo', caption: 'Finished cabinets', photo: photo(a, `preview/${a}`, markup) },
      {
        kind: 'comparison',
        caption: 'Counter seam before and after',
        before: photo(b, `preview/${b}`),
        after: photo(c, `preview/${c}`),
      },
      // Enough items to need more than one page.
      ...Array.from({ length: 4 }, (_, i) => ({
        kind: 'photo',
        caption: `Detail ${i + 1}`,
        photo: photo(a, `preview/${a}`),
      })),
    ];
    const { reportId, revisionId } = await revision(items, 'logo');
    const render = createReportRenderer({ db: database.db, store });

    await render(event(revisionId), logger);

    const r = await row(revisionId);
    expect(r.pdf_status).toBe('ready');
    expect(r.pdf_key).toBe(reportPdfKey(orgId, reportId, 1));
    const pdf = objects.get(r.pdf_key)!;
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(r.pdf_sha256).toBe(sha(pdf));
    expect(Number(r.pdf_size_bytes)).toBe(pdf.length);
    expect(pdf.toString('latin1').match(/\/Type \/Page\b/g)!.length).toBeGreaterThan(1);
    const audit = await sql.query(
      `select action from audit_events where organization_id = $1 and entity_id = $2`,
      [orgId, reportId],
    );
    expect(audit.rows.map((x) => x.action)).toEqual(['report.rendered']);

    // Redelivery: nothing is rendered or recorded again.
    objects.delete(r.pdf_key);
    await render(event(revisionId), logger);
    expect(objects.has(r.pdf_key)).toBe(false);
    expect((await row(revisionId)).pdf_sha256).toBe(r.pdf_sha256);
  });

  it('renders without a missing logo, and records a failure when a photo is gone', async () => {
    const { objects, store } = memoryStore();
    const a = uuidv7();
    objects.set(`preview/${a}`, await webp('#3a7'));
    const render = createReportRenderer({
      db: database.db,
      store: {
        ...store,
        read: (key) =>
          objects.has(key) ? store.read(key) : Promise.reject(new Error(`no object ${key}`)),
      },
    });

    const ok = await revision(
      [{ kind: 'photo', caption: '', photo: photo(a, `preview/${a}`) }],
      'missing-logo',
    );
    await render(event(ok.revisionId), logger);
    expect((await row(ok.revisionId)).pdf_status).toBe('ready');

    const gone = uuidv7();
    const bad = await revision([
      { kind: 'photo', caption: '', photo: photo(gone, `preview/${gone}`) },
    ]);
    await render(event(bad.revisionId), logger);
    const r = await row(bad.revisionId);
    expect(r.pdf_status).toBe('failed');
    expect(r.pdf_key).toBeNull();
    expect(r.pdf_failure).toContain('no object');
    const audit = await sql.query(
      `select action, metadata from audit_events where organization_id = $1 and entity_id = $2`,
      [orgId, bad.reportId],
    );
    expect(audit.rows.map((x) => x.action)).toEqual(['report.render_failed']);
  });

  it('[VIS-010] draws the logo where the frozen profile says, and fails without the logo', async () => {
    const logo = await sharp({
      create: { width: 200, height: 100, channels: 4, background: '#ff0000' },
    })
      .png()
      .toBuffer();
    const base = await sharp({
      create: { width: 1000, height: 500, channels: 3, background: '#0000ff' },
    })
      .jpeg()
      .toBuffer();
    const pixel = async (img: Buffer, x: number, y: number) => {
      const { data, info } = await sharp(img).raw().toBuffer({ resolveWithObject: true });
      const i = (y * info.width + x) * info.channels;
      return [data[i]!, data[i + 1]!, data[i + 2]!];
    };
    const marked = await drawWatermark(base, logo, {
      position: 'bottom_right',
      scalePercent: 20,
      opacityPercent: 100,
    });
    expect([marked.width, marked.height]).toEqual([1000, 500]);
    // 20% of 1000 wide = 200 x 100, 15 px in from the bottom-right corner.
    const [r1, , b1] = await pixel(marked.data, 1000 - 15 - 100, 500 - 15 - 50);
    expect(r1).toBeGreaterThan(200);
    expect(b1).toBeLessThan(60);
    const [r2, , b2] = await pixel(marked.data, 100, 100);
    expect(r2).toBeLessThan(60);
    expect(b2).toBeGreaterThan(200);
    // Half opacity mixes the logo with the photo.
    const faded = await drawWatermark(base, logo, {
      position: 'bottom_right',
      scalePercent: 20,
      opacityPercent: 50,
    });
    const [r3, , b3] = await pixel(faded.data, 1000 - 15 - 100, 500 - 15 - 50);
    expect(r3).toBeGreaterThan(90);
    expect(r3).toBeLessThan(170);
    expect(b3).toBeGreaterThan(90);

    const { objects, store } = memoryStore();
    const a = uuidv7();
    objects.set(`preview/${a}`, await webp('#3a7'));
    objects.set('logo', logo);
    const watermark = { position: 'top_left', scalePercent: 15, opacityPercent: 60 };
    const items = [{ kind: 'photo', caption: 'Done', photo: photo(a, `preview/${a}`) }];
    const render = createReportRenderer({ db: database.db, store });
    const ok = await revision(items, 'logo', { watermark });
    await render(event(ok.revisionId), logger);
    expect((await row(ok.revisionId)).pdf_status).toBe('ready');

    const missing = await revision(items, 'gone', { watermark });
    await render(event(missing.revisionId), logger);
    expect(await row(missing.revisionId)).toMatchObject({ pdf_status: 'failed' });
  });
});
