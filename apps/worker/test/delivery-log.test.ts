import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { v7 as uuidv7 } from 'uuid';
import { createDatabase, type DatabaseHandle } from '@fsm/database';
import { createDeliveryRecorder } from '../src/email/delivery-log.js';
import type { DomainEventJob } from '../src/queues.js';

describe('[NOT-001] delivery log', () => {
  let database: DatabaseHandle;
  let sql: pg.Client;
  const orgId = uuidv7();

  beforeAll(async () => {
    database = createDatabase({
      url: inject('databaseUrls').worker,
      applicationName: 'delivery-log-test',
    });
    sql = new pg.Client({ connectionString: inject('databaseUrls').migrator });
    await sql.connect();
    await sql.query(
      `insert into organizations (id, name, display_name, slug, country_code, default_currency, timezone, locale)
       values ($1, 'Mail Co', 'Mail Co', $2, 'US', 'USD', 'UTC', 'en-US')`,
      [orgId, `mail-${process.pid}-${Date.now()}`],
    );
  });
  afterAll(async () => {
    await sql.end();
    await database.close();
  });

  async function queued() {
    const id = uuidv7();
    await sql.query(
      `insert into notification_messages (id, organization_id, template, recipient_email, status)
       values ($1, $2, 'test', 'ops@example.test', 'queued')`,
      [id, orgId],
    );
    return id;
  }
  const event = { organizationId: orgId } as DomainEventJob;
  const row = async (id: string) =>
    (
      await sql.query(
        `select status, attempts, last_error, sent_at from notification_messages where id = $1`,
        [id],
      )
    ).rows[0];

  it('counts attempts, keeps the last error, and never moves a sent message back', async () => {
    const record = createDeliveryRecorder(database.db);
    const id = await queued();
    await record(event, id, { status: 'failed', error: 'smtp down' });
    expect(await row(id)).toMatchObject({ status: 'failed', attempts: 1, last_error: 'smtp down' });

    await record(event, id, { status: 'sent' });
    const sent = await row(id);
    expect(sent).toMatchObject({ status: 'sent', attempts: 2, last_error: null });
    expect(sent.sent_at).not.toBeNull();

    await record(event, id, { status: 'failed', error: 'late' });
    expect(await row(id)).toMatchObject({ status: 'sent', attempts: 2 });
  });

  it('cannot touch another organization’s messages', async () => {
    const record = createDeliveryRecorder(database.db);
    const id = await queued();
    await record({ organizationId: uuidv7() } as DomainEventJob, id, { status: 'sent' });
    expect(await row(id)).toMatchObject({ status: 'queued', attempts: 0 });
  });
});
