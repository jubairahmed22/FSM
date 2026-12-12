import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import type { DbExecutor } from './client.js';
import { webhookDeliveries, webhookEndpoints } from './schema/index.js';

/** Mirrors WEBHOOK_SCHEMA_VERSION / WEBHOOK_MAX_ATTEMPTS in @fsm/domain. */
export const WEBHOOK_ENVELOPE_VERSION = 1;
export const WEBHOOK_DEFAULT_MAX_ATTEMPTS = 8;

export interface WebhookEnvelopeInput {
  eventId: string;
  type: string;
  occurredAt: Date;
  organizationId: string;
  data: Record<string, unknown>;
}

/** The body every consumer receives (PRD §9.4), in snake_case like most webhook APIs. */
export function webhookEnvelope(input: WebhookEnvelopeInput): Record<string, unknown> {
  return {
    id: input.eventId,
    type: input.type,
    schema_version: WEBHOOK_ENVELOPE_VERSION,
    occurred_at: input.occurredAt.toISOString(),
    organization_id: input.organizationId,
    data: input.data,
  };
}

/** A new signing secret: `whsec_` and 32 random bytes, base64url. */
export const newWebhookSecret = () => `whsec_${randomBytes(32).toString('base64url')}`;

/** Hex HMAC-SHA256 of `${timestamp}.${body}`. */
export function webhookSignature(secret: string, timestamp: number, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

/** `t=<unix seconds>,v1=<sig>[,v1=<sig>]`: one v1 per secret that is currently valid. */
export function webhookSignatureHeader(secrets: string[], timestamp: number, body: string): string {
  return [
    `t=${timestamp}`,
    ...secrets.map((s) => `v1=${webhookSignature(s, timestamp, body)}`),
  ].join(',');
}

/**
 * Reference verification, as a consumer should do it: recompute with its secret, compare in
 * constant time, and reject stale timestamps so a captured request cannot be replayed later.
 */
export function verifyWebhookSignature(
  header: string,
  body: string,
  secret: string,
  options: { toleranceSeconds?: number; now?: number } = {},
): boolean {
  const parts = header.split(',').map((p) => p.trim().split('=') as [string, string]);
  const t = Number(parts.find(([k]) => k === 't')?.[1]);
  if (!Number.isInteger(t)) return false;
  const now = options.now ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - t) > (options.toleranceSeconds ?? 300)) return false;
  const expected = Buffer.from(webhookSignature(secret, t, body), 'hex');
  return parts.some(([k, v]) => {
    if (k !== 'v1' || !v) return false;
    const given = Buffer.from(v, 'hex');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

/**
 * Creates one pending delivery per enabled endpoint subscribed to `type`, in a tenant-scoped
 * transaction. The (endpoint, event) unique key makes this idempotent: a redelivered outbox job
 * adds nothing. Returns the number of deliveries created.
 */
export async function fanOutWebhookEvent(
  tx: DbExecutor,
  event: WebhookEnvelopeInput,
): Promise<number> {
  const endpoints = await tx
    .select({ id: webhookEndpoints.id })
    .from(webhookEndpoints)
    .where(
      and(
        eq(webhookEndpoints.organizationId, event.organizationId),
        eq(webhookEndpoints.enabled, true),
        sql`${event.type} = any(${webhookEndpoints.eventTypes})`,
      ),
    );
  if (endpoints.length === 0) return 0;
  const body = webhookEnvelope(event);
  const created = await tx
    .insert(webhookDeliveries)
    .values(
      endpoints.map((e) => ({
        organizationId: event.organizationId,
        endpointId: e.id,
        eventId: event.eventId,
        eventType: event.type,
        body,
        maxAttempts: WEBHOOK_DEFAULT_MAX_ATTEMPTS,
        nextAttemptAt: sql`now()`,
      })),
    )
    .onConflictDoNothing({ target: [webhookDeliveries.endpointId, webhookDeliveries.eventId] })
    .returning({ id: webhookDeliveries.id });
  return created.length;
}
