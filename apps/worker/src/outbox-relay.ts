import { setTimeout as sleep } from 'node:timers/promises';
import type { Logger } from 'pino';
import { relayOutboxBatch, type Database, type OutboxEvent } from '@fsm/database';

export interface OutboxRelayOptions {
  db: Database;
  publish: (event: OutboxEvent) => Promise<void>;
  batchSize: number;
  pollIntervalMs: number;
  logger: Logger;
  signal: AbortSignal;
}

/**
 * Polls the outbox until aborted. A full batch is followed immediately by the next one; otherwise
 * the loop waits for the poll interval. Errors are logged and retried, never fatal.
 */
export async function runOutboxRelay(options: OutboxRelayOptions): Promise<void> {
  const { db, publish, batchSize, pollIntervalMs, logger, signal } = options;
  while (!signal.aborted) {
    let busy = false;
    try {
      const result = await relayOutboxBatch(db, { limit: batchSize, publish });
      if (result.published || result.failed) logger.info(result, 'outbox relay pass');
      busy = result.published + result.failed >= batchSize;
    } catch (error) {
      logger.error({ err: error }, 'outbox relay pass failed');
    }
    if (!busy) {
      await sleep(pollIntervalMs, undefined, { signal }).catch(() => undefined);
    }
  }
}
