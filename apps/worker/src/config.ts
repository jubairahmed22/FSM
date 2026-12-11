import { z } from 'zod';

// Matches infrastructure/seaweedfs/s3.json; development and test only.
const LOCAL_STORAGE = {
  endpoint: 'http://localhost:8333',
  accessKeyId: 'fsm-local-access',
  secretAccessKey: 'fsm-local-secret-not-for-production',
};

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    DATABASE_URL: z.url().optional(),
    REDIS_URL: z.url().optional(),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(100).default(1000),
    OUTBOX_BATCH_SIZE: z.coerce.number().int().min(1).max(1000).default(100),
    /** Port for /health/live and /health/ready; 0 turns the health server off. */
    WORKER_HEALTH_PORT: z.coerce.number().int().min(0).max(65535).default(9091),
    /** Due outbox events older than this make the worker report not ready. */
    OUTBOX_STALE_SECONDS: z.coerce.number().int().min(10).default(300),
    /** SMTP connection URL, e.g. smtp://user:pass@smtp.example.com:587. Mailpit locally. */
    SMTP_URL: z.url().optional(),
    MAIL_FROM: z.string().min(3).default('FSM <no-reply@fsm.test>'),
    STORAGE_ENDPOINT: z.url().optional(),
    STORAGE_REGION: z.string().default('us-east-1'),
    STORAGE_BUCKET: z.string().min(3).default('fsm-local'),
    STORAGE_ACCESS_KEY: z.string().min(1).optional(),
    STORAGE_SECRET_KEY: z.string().min(1).optional(),
    STORAGE_FORCE_PATH_STYLE: z.stringbool().default(true),
  })
  .transform((env, ctx) => {
    const dev = env.NODE_ENV !== 'production';
    const databaseUrl =
      env.DATABASE_URL ??
      (dev ? 'postgres://fsm_worker:fsm_worker_dev@localhost:5432/fsm' : undefined);
    const redisUrl = env.REDIS_URL ?? (dev ? 'redis://localhost:6379' : undefined);
    if (!databaseUrl)
      ctx.addIssue({ code: 'custom', path: ['DATABASE_URL'], message: 'Required in production' });
    if (!redisUrl)
      ctx.addIssue({ code: 'custom', path: ['REDIS_URL'], message: 'Required in production' });
    const smtpUrl = env.SMTP_URL ?? (dev ? 'smtp://localhost:1025' : undefined);
    if (!smtpUrl)
      ctx.addIssue({ code: 'custom', path: ['SMTP_URL'], message: 'Required in production' });
    for (const key of ['STORAGE_ENDPOINT', 'STORAGE_ACCESS_KEY', 'STORAGE_SECRET_KEY'] as const) {
      if (!dev && !env[key]) {
        ctx.addIssue({ code: 'custom', path: [key], message: 'Required in production' });
      }
    }
    if (!databaseUrl || !redisUrl || !smtpUrl) return z.NEVER;
    return {
      nodeEnv: env.NODE_ENV,
      databaseUrl,
      redisUrl,
      logLevel: env.LOG_LEVEL,
      outboxPollIntervalMs: env.OUTBOX_POLL_INTERVAL_MS,
      outboxBatchSize: env.OUTBOX_BATCH_SIZE,
      healthPort: env.WORKER_HEALTH_PORT,
      outboxStaleSeconds: env.OUTBOX_STALE_SECONDS,
      smtpUrl,
      mailFrom: env.MAIL_FROM,
      storage: {
        endpoint: env.STORAGE_ENDPOINT ?? LOCAL_STORAGE.endpoint,
        region: env.STORAGE_REGION,
        bucket: env.STORAGE_BUCKET,
        accessKeyId: env.STORAGE_ACCESS_KEY ?? LOCAL_STORAGE.accessKeyId,
        secretAccessKey: env.STORAGE_SECRET_KEY ?? LOCAL_STORAGE.secretAccessKey,
        forcePathStyle: env.STORAGE_FORCE_PATH_STYLE,
      },
    };
  });

export type WorkerConfig = z.output<typeof EnvSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const result = EnvSchema.safeParse(env);
  if (!result.success) {
    const fields = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid worker configuration: ${fields}`);
  }
  return result.data;
}
