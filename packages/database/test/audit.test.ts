import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { v7 as uuidv7 } from 'uuid';
import { recordAuditEvent } from '../src/audit.js';
import type { DatabaseHandle } from '../src/client.js';
import { withTenant } from '../src/tenant.js';
import { appDatabase, connectAs, setContext, sqlState, unique } from './helpers.js';

describe('[PLAT-008] append-only audit events', () => {
  let handle: DatabaseHandle;
  let app: pg.Client;
  let orgId: string;
  let eventId: string;

  beforeAll(async () => {
    handle = appDatabase();
    app = await connectAs('app');
    orgId = uuidv7();
    await setContext(app, orgId);
    await app.query(
      `insert into organizations (id, name, display_name, slug, country_code, default_currency, timezone, locale)
       values ($1, 'Audit Co', 'Audit Co', $2, 'GB', 'GBP', 'Europe/London', 'en-GB')`,
      [orgId, unique('audit').toLowerCase()],
    );
    ({ id: eventId } = await withTenant(handle.db, { organizationId: orgId }, (tx) =>
      recordAuditEvent(tx, {
        organizationId: orgId,
        actor: { type: 'system' },
        action: 'test.privileged_action',
        entityType: 'organization',
        entityId: orgId,
        request: { requestId: 'req-1', ipAddress: '203.0.113.7', userAgent: 'vitest' },
        metadata: { reason: 'integration test' },
      }),
    ));
  });

  afterAll(async () => {
    await app.end();
    await handle.close();
  });

  it('records actor, target, action, timestamp and request context', async () => {
    const { rows } = await app.query('select * from audit_events where id = $1', [eventId]);
    expect(rows[0]).toMatchObject({
      organization_id: orgId,
      actor_type: 'system',
      actor_user_id: null,
      action: 'test.privileged_action',
      entity_type: 'organization',
      entity_id: orgId,
      request_id: 'req-1',
      ip_address: '203.0.113.7',
      user_agent: 'vitest',
      metadata: { reason: 'integration test' },
    });
    expect(rows[0].occurred_at).toBeInstanceOf(Date);
  });

  it('runtime roles cannot update, delete or truncate audit events', async () => {
    expect(
      await sqlState(app.query(`update audit_events set action = 'x' where id = $1`, [eventId])),
    ).toBe('42501');
    expect(await sqlState(app.query('delete from audit_events where id = $1', [eventId]))).toBe(
      '42501',
    );
    expect(await sqlState(app.query('truncate audit_events'))).toBe('42501');
    const worker = await connectAs('worker');
    try {
      expect(
        await sqlState(worker.query('delete from audit_events where id = $1', [eventId])),
      ).toBe('42501');
    } finally {
      await worker.end();
    }
  });

  it('even the schema owner cannot modify audit events', async () => {
    const migrator = await connectAs('migrator');
    try {
      expect(
        await sqlState(
          migrator.query(`update audit_events set action = 'x' where id = $1`, [eventId]),
        ),
      ).toBe('42501');
      expect(
        await sqlState(migrator.query('delete from audit_events where id = $1', [eventId])),
      ).toBe('42501');
    } finally {
      await migrator.end();
    }
  });

  it('requires a user id exactly when the actor is a user', async () => {
    const state = await sqlState(
      app.query(
        `insert into audit_events (id, organization_id, actor_type, action, entity_type) values ($1, $2, 'user', 'x', 'y')`,
        [uuidv7(), orgId],
      ),
    );
    expect(state).toBe('23514');
  });

  it('refuses metadata keys that look like secrets', async () => {
    await expect(
      withTenant(handle.db, { organizationId: orgId }, (tx) =>
        recordAuditEvent(tx, {
          organizationId: orgId,
          actor: { type: 'system' },
          action: 'test.leak',
          entityType: 'organization',
          metadata: { nested: { accessToken: 'abc' } },
        }),
      ),
    ).rejects.toThrow(/sensitive/);
  });

  it('rolls back with the surrounding transaction', async () => {
    const action = `test.rollback.${unique('a')}`;
    await expect(
      withTenant(handle.db, { organizationId: orgId }, async (tx) => {
        await recordAuditEvent(tx, {
          organizationId: orgId,
          actor: { type: 'system' },
          action,
          entityType: 'organization',
        });
        throw new Error('abort');
      }),
    ).rejects.toThrow('abort');
    const { rowCount } = await app.query('select 1 from audit_events where action = $1', [action]);
    expect(rowCount).toBe(0);
  });
});
