import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { accounts, newId, sessions, users, verifications, type Database } from '@fsm/database';
import type { AppConfig } from '../../config.js';

/**
 * Better Auth instance (ADR-0003). Uses our Drizzle tables and UUIDv7 ids. Mounted at /api/auth;
 * the rest of the API only calls `api.getSession`.
 */
export function createAuth(db: Database, config: AppConfig) {
  return betterAuth({
    appName: 'FSM',
    baseURL: config.publicUrl,
    basePath: '/api/auth',
    secret: config.authSecret,
    trustedOrigins: [config.webOrigin, config.publicUrl],
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: { user: users, session: sessions, account: accounts, verification: verifications },
    }),
    user: {
      additionalFields: {
        // Disabled users cannot use the API even with a live session.
        status: { type: 'string', input: false, required: false, defaultValue: 'active' },
      },
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      autoSignIn: true,
      // Turned on with the email pipeline (Sprint 2B).
      requireEmailVerification: false,
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
    },
    rateLimit: {
      enabled: config.authRateLimitEnabled,
      window: 60,
      max: 30,
      customRules: {
        '/sign-in/email': { window: 60, max: 5 },
        '/sign-up/email': { window: 60, max: 5 },
      },
    },
    advanced: {
      cookiePrefix: 'fsm',
      useSecureCookies: config.nodeEnv === 'production',
      database: { generateId: () => newId() },
    },
    telemetry: { enabled: false },
  });
}

export type Auth = ReturnType<typeof createAuth>;
export const AUTH = Symbol('AUTH');
