import { Queue, Worker } from 'bullmq';
import { pino } from 'pino';
import { createDatabase, loadDataKey } from '@fsm/database';
import { loadConfig } from './config.js';
import { createDomainEventProcessor, createHandlers } from './consumers.js';
import { createSmtpMailer } from './email/mailer.js';
import { createMediaProcessor } from './media/process-media.js';
import { createRedactionProcessor } from './media/redact-media.js';
import {
  createShareWatermarkProcessor,
  createShareWatermarkRemover,
} from './media/share-watermarks.js';
import { createTesseractRecognizer } from './media/ocr.js';
import { createTextScanProcessor } from './media/scan-text.js';
import { createDeliveryRecorder } from './email/delivery-log.js';
import { createReportRenderer } from './reports/render-report.js';
import { createS3MediaStore } from './media/storage.js';
import { startHealthServer } from './health.js';
import { runOutboxRelay } from './outbox-relay.js';
import { createWebhookFanOut } from './webhooks/fan-out.js';
import { runWebhookDispatcher } from './webhooks/dispatcher.js';
import {
  createDomainEventPublisher,
  createRedis,
  DOMAIN_EVENTS_QUEUE,
  type DomainEventJob,
} from './queues.js';

const config = loadConfig();
const logger = pino({ level: config.logLevel, base: { service: 'fsm-worker' } });
const database = createDatabase({
  url: config.databaseUrl,
  applicationName: 'fsm-worker',
  maxConnections: 5,
});
const redis = createRedis(config.redisUrl);

const queue = new Queue<DomainEventJob>(DOMAIN_EVENTS_QUEUE, { connection: redis });
const mediaStore = createS3MediaStore(config.storage);
const recognizer = createTesseractRecognizer();
const handlers = createHandlers({
  mailer: createSmtpMailer(config.smtpUrl, config.mailFrom),
  redis,
  processMedia: createMediaProcessor({ db: database.db, store: mediaStore }),
  redactMedia: createRedactionProcessor({ db: database.db, store: mediaStore }),
  watermarkShare: createShareWatermarkProcessor({ db: database.db, store: mediaStore }),
  removeShareWatermarks: createShareWatermarkRemover({ db: database.db, store: mediaStore }),
  scanText: createTextScanProcessor({ db: database.db, store: mediaStore, recognizer }),
  renderReport: createReportRenderer({ db: database.db, store: mediaStore }),
  recordDelivery: createDeliveryRecorder(database.db),
  fanOutWebhook: createWebhookFanOut(database.db),
});
const worker = new Worker<DomainEventJob>(
  DOMAIN_EVENTS_QUEUE,
  createDomainEventProcessor(logger, handlers),
  {
    connection: createRedis(config.redisUrl),
    concurrency: 10,
  },
);
worker.on('failed', (job, err) => logger.warn({ jobId: job?.id, err }, 'domain event job failed'));

const shutdown = new AbortController();
const relay = runOutboxRelay({
  db: database.db,
  publish: createDomainEventPublisher(queue),
  batchSize: config.outboxBatchSize,
  pollIntervalMs: config.outboxPollIntervalMs,
  logger,
  signal: shutdown.signal,
});
const dispatcher = runWebhookDispatcher({
  db: database.db,
  key: loadDataKey(config.dataEncryptionKey, config.nodeEnv === 'production'),
  ...config.webhooks,
  logger,
  signal: shutdown.signal,
});
const health =
  config.healthPort > 0
    ? startHealthServer(
        { database, redis, queue, outboxStaleSeconds: config.outboxStaleSeconds },
        config.healthPort,
      )
    : null;
logger.info({ healthPort: config.healthPort || null }, 'worker started');

let stopping = false;
async function stop(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, 'worker stopping');
  shutdown.abort();
  health?.close();
  await relay;
  await dispatcher;
  await worker.close();
  await queue.close();
  redis.disconnect();
  await recognizer.close();
  mediaStore.destroy();
  await database.close();
  logger.info('worker stopped');
}
process.once('SIGTERM', () => void stop('SIGTERM'));
process.once('SIGINT', () => void stop('SIGINT'));
