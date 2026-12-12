import { lookup } from 'node:dns/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Logger } from 'pino';
import {
  WEBHOOK_SIGNATURE_HEADER,
  isPrivateAddress,
  isWebhookSuccess,
  webhookRetryDelayMs,
} from '@fsm/domain';
import {
  and,
  eq,
  openSecret,
  sql,
  webhookDeliveries,
  webhookDeliveryAttempts,
  webhookEndpoints,
  webhookSignatureHeader,
  withTenant,
  type DataKey,
  type Database,
} from '@fsm/database';

export interface WebhookDispatcherOptions {
  db: Database;
  key: DataKey;
  batchSize: number;
  pollIntervalMs: number;
  /** Per-request timeout. */
  timeoutMs: number;
  /** Allow private-network targets (development and tests only). */
  allowPrivateNetwork: boolean;
  logger: Logger;
  signal: AbortSignal;
  fetch?: typeof fetch;
  random?: () => number;
}

/** How long a claimed delivery stays invisible to other dispatchers. */
const LEASE_SECONDS = 120;
const EXCERPT_BYTES = 1024;

type Claimed = {
  id: string;
  organization_id: string;
  endpoint_id: string;
  attempts: number;
  max_attempts: number;
};

/**
 * Claims due deliveries across tenants by pushing their next attempt out by a lease, so several
 * worker instances never send the same delivery at once and a crashed one releases its claim.
 */
async function claim(db: Database, limit: number): Promise<Claimed[]> {
  const result = await db.execute<Claimed>(sql`
    update webhook_deliveries
       set next_attempt_at = now() + make_interval(secs => ${LEASE_SECONDS})
     where id in (
       select id from webhook_deliveries
        where status = 'pending' and next_attempt_at <= now()
        order by next_attempt_at, id
        limit ${limit}
        for update skip locked)
     returning id, organization_id, endpoint_id, attempts, max_attempts`);
  return result.rows;
}

async function readExcerpt(response: Response): Promise<string | null> {
  try {
    const text = await response.text();
    return text ? Buffer.from(text).subarray(0, EXCERPT_BYTES).toString('utf8') : null;
  } catch {
    return null;
  }
}

async function assertPublicTarget(url: URL) {
  const addresses = await lookup(url.hostname, { all: true });
  if (addresses.some((a) => isPrivateAddress(a.address))) {
    throw new Error('Endpoint resolves to a private network address');
  }
}

/** Sends one claimed delivery and records the attempt and the delivery's new state. */
export async function deliverOne(
  options: Omit<WebhookDispatcherOptions, 'signal' | 'batchSize' | 'pollIntervalMs'>,
  claimed: Claimed,
): Promise<'succeeded' | 'retry' | 'failed'> {
  const { db, key, timeoutMs, allowPrivateNetwork, logger } = options;
  const doFetch = options.fetch ?? fetch;
  const tenant = { organizationId: claimed.organization_id };
  const loaded = await withTenant(db, tenant, async (tx) => {
    const [row] = await tx
      .select({ delivery: webhookDeliveries, endpoint: webhookEndpoints })
      .from(webhookDeliveries)
      .innerJoin(
        webhookEndpoints,
        and(
          eq(webhookEndpoints.organizationId, webhookDeliveries.organizationId),
          eq(webhookEndpoints.id, webhookDeliveries.endpointId),
        ),
      )
      .where(
        and(
          eq(webhookDeliveries.organizationId, claimed.organization_id),
          eq(webhookDeliveries.id, claimed.id),
        ),
      );
    return row;
  });
  if (!loaded || loaded.delivery.status !== 'pending') return 'failed';
  const { delivery, endpoint } = loaded;

  const attempt = delivery.attempts + 1;
  const startedAt = Date.now();
  let statusCode: number | null = null;
  let error: string | null = null;
  let excerpt: string | null = null;
  if (!endpoint.enabled) {
    error = 'Endpoint is paused';
  } else {
    try {
      const url = new URL(endpoint.url);
      if (!allowPrivateNetwork) await assertPublicTarget(url);
      const secrets = [openSecret(endpoint.secretSealed, key)];
      if (
        endpoint.previousSecretSealed &&
        endpoint.previousSecretExpiresAt &&
        endpoint.previousSecretExpiresAt > new Date()
      ) {
        secrets.push(openSecret(endpoint.previousSecretSealed, key));
      }
      const body = JSON.stringify(delivery.body);
      const timestamp = Math.floor(Date.now() / 1000);
      const response = await doFetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'user-agent': 'FSM-Webhooks/1',
          'fsm-event-id': delivery.eventId,
          'fsm-event-type': delivery.eventType,
          [WEBHOOK_SIGNATURE_HEADER.toLowerCase()]: webhookSignatureHeader(
            secrets,
            timestamp,
            body,
          ),
        },
        body,
        // A redirect could point anywhere; the endpoint must answer at its own URL.
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
      statusCode = response.status;
      excerpt = await readExcerpt(response);
      if (!isWebhookSuccess(statusCode)) error = `HTTP ${statusCode}`;
    } catch (cause) {
      error =
        cause instanceof Error
          ? cause.name === 'TimeoutError'
            ? `No answer within ${timeoutMs / 1000} seconds`
            : cause.message.slice(0, 300)
          : 'Request failed';
    }
  }
  const durationMs = Date.now() - startedAt;
  const ok = isWebhookSuccess(statusCode) && endpoint.enabled;
  const exhausted = !ok && (attempt >= delivery.maxAttempts || !endpoint.enabled);
  const outcome = ok ? 'succeeded' : exhausted ? 'failed' : 'retry';
  const retryAt = new Date(Date.now() + webhookRetryDelayMs(attempt, options.random));

  await withTenant(db, tenant, async (tx) => {
    await tx.insert(webhookDeliveryAttempts).values({
      organizationId: delivery.organizationId,
      deliveryId: delivery.id,
      attempt,
      durationMs,
      statusCode,
      error,
      responseExcerpt: excerpt,
    });
    await tx
      .update(webhookDeliveries)
      .set({
        attempts: attempt,
        lastAttemptAt: sql`now()`,
        lastStatusCode: statusCode,
        lastError: error,
        status: outcome === 'retry' ? 'pending' : outcome,
        nextAttemptAt: outcome === 'retry' ? retryAt : null,
        deliveredAt: ok ? sql`now()` : null,
      })
      .where(
        and(
          eq(webhookDeliveries.organizationId, delivery.organizationId),
          eq(webhookDeliveries.id, delivery.id),
        ),
      );
  });
  // The URL can carry a token in its path; log the endpoint id only.
  logger.info(
    { deliveryId: delivery.id, endpointId: endpoint.id, attempt, statusCode, outcome },
    'webhook delivery attempt',
  );
  return outcome;
}

/** One pass: claim a batch and send it concurrently. Returns how many were claimed. */
export async function dispatchWebhookBatch(
  options: Omit<WebhookDispatcherOptions, 'signal' | 'pollIntervalMs'>,
): Promise<number> {
  const claimed = await claim(options.db, options.batchSize);
  await Promise.all(
    claimed.map((c) =>
      deliverOne(options, c).catch((error) =>
        options.logger.error({ err: error, deliveryId: c.id }, 'webhook delivery crashed'),
      ),
    ),
  );
  return claimed.length;
}

/** Polls for due deliveries until aborted; errors are logged, never fatal. */
export async function runWebhookDispatcher(options: WebhookDispatcherOptions): Promise<void> {
  const { pollIntervalMs, logger, signal, batchSize } = options;
  while (!signal.aborted) {
    let busy = false;
    try {
      busy = (await dispatchWebhookBatch(options)) >= batchSize;
    } catch (error) {
      logger.error({ err: error }, 'webhook dispatch pass failed');
    }
    if (!busy) await sleep(pollIntervalMs, undefined, { signal }).catch(() => undefined);
  }
}
