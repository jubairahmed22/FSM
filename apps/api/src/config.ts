import { z } from 'zod';

// Development-only secret; production must set AUTH_SECRET from the secrets manager.
const DEV_AUTH_SECRET = 'fsm-local-development-secret-not-for-production';
// Matches infrastructure/seaweedfs/s3.json; development and test only.
const LOCAL_STORAGE = {
  endpoint: 'http://localhost:8333',
  accessKeyId: 'fsm-local-access',
  secretAccessKey: 'fsm-local-secret-not-for-production',
};
const LOCAL_DATABASE_URL = 'postgres://fsm_app:fsm_app_dev@localhost:5432/fsm';

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    DATABASE_URL: z.url().optional(),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    WEB_ORIGIN: z.url().default('http://localhost:3000'),
    API_DOCS_ENABLED: z.stringbool().optional(),
    TRUST_PROXY: z.stringbool().default(false),
    /** Signs session cookies. At least 32 random characters; required in production. */
    AUTH_SECRET: z.string().min(32).optional(),
    /** Public origin users reach the app on; the web app proxies /api/* here (ADR-0003). */
    PUBLIC_URL: z.url().optional(),
    AUTH_RATE_LIMIT_ENABLED: z.stringbool().optional(),
    /** Valkey/Redis for shared rate limits (and queues in the worker). */
    REDIS_URL: z.url().default('redis://localhost:6379'),
    /** Public form submissions per client IP per form in 10 minutes (REQ-004). */
    PUBLIC_FORM_RATE_LIMIT: z.coerce.number().int().min(1).default(5),
    /** PRD 15.3: how often the time-based sweeps run; 0 turns them off (the default in tests). */
    SWEEP_INTERVAL_MS: z.coerce.number().int().min(0).optional(),
    /** S3-compatible object storage the API talks to (local: SeaweedFS from Compose). */
    STORAGE_ENDPOINT: z.url().optional(),
    /** Endpoint browsers use for presigned URLs, if different from STORAGE_ENDPOINT. */
    STORAGE_PUBLIC_ENDPOINT: z.url().optional(),
    STORAGE_REGION: z.string().default('us-east-1'),
    STORAGE_BUCKET: z.string().min(3).default('fsm-local'),
    STORAGE_ACCESS_KEY: z.string().min(1).optional(),
    STORAGE_SECRET_KEY: z.string().min(1).optional(),
    STORAGE_FORCE_PATH_STYLE: z.stringbool().default(true),
    /** VIS-032: base64 32-byte key that seals webhook signing secrets. */
    DATA_ENCRYPTION_KEY: z.string().min(1).optional(),
    /** Allow http:// and private-network webhook URLs (defaults on outside production). */
    WEBHOOK_ALLOW_INSECURE_URLS: z.stringbool().optional(),
    /**
     * FIN-006: payment provider for online invoice payments. `none` turns them off. `stripe` is
     * the real provider (D-4). `sandbox` is a simulated provider for development and tests,
     * refused in production. Defaults to `sandbox` outside production and `none` in production.
     */
    PAYMENT_PROVIDER: z.enum(['none', 'sandbox', 'stripe']).optional(),
    /** D-4: a restricted Stripe key (rk_…) for the platform account; keep it in a secrets vault. */
    STRIPE_SECRET_KEY: z
      .string()
      .regex(/^(sk|rk)_(test|live)_\w+$/, 'Must be a Stripe secret or restricted key')
      .optional(),
    /** D-4: signing secret (whsec_…) of the Connect webhook endpoint for connected accounts. */
    STRIPE_WEBHOOK_SECRET: z
      .string()
      .regex(/^whsec_\w+$/, 'Must be a Stripe webhook signing secret')
      .optional(),
  })
  .transform((env, ctx) => {
    const databaseUrl =
      env.DATABASE_URL ?? (env.NODE_ENV === 'production' ? undefined : LOCAL_DATABASE_URL);
    if (!databaseUrl) {
      ctx.addIssue({ code: 'custom', path: ['DATABASE_URL'], message: 'Required in production' });
      return z.NEVER;
    }
    const authSecret =
      env.AUTH_SECRET ?? (env.NODE_ENV === 'production' ? undefined : DEV_AUTH_SECRET);
    if (!authSecret) {
      ctx.addIssue({ code: 'custom', path: ['AUTH_SECRET'], message: 'Required in production' });
      return z.NEVER;
    }
    const production = env.NODE_ENV === 'production';
    for (const key of ['STORAGE_ENDPOINT', 'STORAGE_ACCESS_KEY', 'STORAGE_SECRET_KEY'] as const) {
      if (production && !env[key]) {
        ctx.addIssue({ code: 'custom', path: [key], message: 'Required in production' });
        return z.NEVER;
      }
    }
    if (production && !env.DATA_ENCRYPTION_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['DATA_ENCRYPTION_KEY'],
        message: 'Required in production',
      });
      return z.NEVER;
    }
    const paymentProvider = env.PAYMENT_PROVIDER ?? (production ? 'none' : 'sandbox');
    if (production && paymentProvider === 'sandbox') {
      ctx.addIssue({
        code: 'custom',
        path: ['PAYMENT_PROVIDER'],
        message: 'The sandbox provider takes no real money and is refused in production',
      });
      return z.NEVER;
    }
    if (paymentProvider === 'stripe') {
      for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'] as const) {
        if (!env[key]) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: 'Required with PAYMENT_PROVIDER=stripe',
          });
          return z.NEVER;
        }
      }
    }
    const storageEndpoint = env.STORAGE_ENDPOINT ?? LOCAL_STORAGE.endpoint;
    return {
      redisUrl: env.REDIS_URL,
      publicFormRateLimit: env.PUBLIC_FORM_RATE_LIMIT,
      sweepIntervalMs: env.SWEEP_INTERVAL_MS ?? (env.NODE_ENV === 'test' ? 0 : 5 * 60_000),
      storage: {
        endpoint: storageEndpoint,
        publicEndpoint: env.STORAGE_PUBLIC_ENDPOINT ?? storageEndpoint,
        region: env.STORAGE_REGION,
        bucket: env.STORAGE_BUCKET,
        accessKeyId: env.STORAGE_ACCESS_KEY ?? LOCAL_STORAGE.accessKeyId,
        secretAccessKey: env.STORAGE_SECRET_KEY ?? LOCAL_STORAGE.secretAccessKey,
        forcePathStyle: env.STORAGE_FORCE_PATH_STYLE,
        /** Local stores start empty; create the bucket on boot outside production. */
        createBucket: !production,
      },
      nodeEnv: env.NODE_ENV,
      authSecret,
      publicUrl: env.PUBLIC_URL ?? env.WEB_ORIGIN,
      authRateLimitEnabled: env.AUTH_RATE_LIMIT_ENABLED ?? env.NODE_ENV !== 'test',
      port: env.PORT,
      databaseUrl,
      logLevel: env.LOG_LEVEL,
      webOrigin: env.WEB_ORIGIN,
      apiDocsEnabled: env.API_DOCS_ENABLED ?? env.NODE_ENV !== 'production',
      trustProxy: env.TRUST_PROXY,
      dataEncryptionKey: env.DATA_ENCRYPTION_KEY,
      webhookAllowInsecureUrls: env.WEBHOOK_ALLOW_INSECURE_URLS ?? !production,
      paymentProvider: paymentProvider === 'none' ? null : paymentProvider,
      stripe: (paymentProvider === 'stripe'
        ? { secretKey: env.STRIPE_SECRET_KEY!, webhookSecret: env.STRIPE_WEBHOOK_SECRET! }
        : null) as StripeConfig | null,
    };
  });

/** D-4. `httpClient` is a test seam only (a fake Stripe); it never comes from the environment. */
export interface StripeConfig {
  secretKey: string;
  webhookSecret: string;
  httpClient?: unknown;
}

export type AppConfig = z.output<typeof EnvSchema>;

export const APP_CONFIG = Symbol('APP_CONFIG');

/** Parses process.env; throws with every invalid variable listed. Secrets are never echoed. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = EnvSchema.safeParse(env);
  if (!result.success) {
    const fields = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid API configuration: ${fields}`);
  }
  return result.data;
}
