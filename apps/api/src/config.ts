import { z } from 'zod';

// Development-only secret; production must set AUTH_SECRET from the secrets manager.
const DEV_AUTH_SECRET = 'fsm-local-development-secret-not-for-production';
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
    return {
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
    };
  });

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
