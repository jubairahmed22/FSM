import { z } from 'zod';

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
    /** SMTP connection URL, e.g. smtp://user:pass@smtp.example.com:587. Mailpit locally. */
    SMTP_URL: z.url().optional(),
    MAIL_FROM: z.string().min(3).default('FSM <no-reply@fsm.test>'),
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
    if (!databaseUrl || !redisUrl || !smtpUrl) return z.NEVER;
    return {
      nodeEnv: env.NODE_ENV,
      databaseUrl,
      redisUrl,
      logLevel: env.LOG_LEVEL,
      outboxPollIntervalMs: env.OUTBOX_POLL_INTERVAL_MS,
      outboxBatchSize: env.OUTBOX_BATCH_SIZE,
      smtpUrl,
      mailFrom: env.MAIL_FROM,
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
