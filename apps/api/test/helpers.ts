import type { INestApplication } from '@nestjs/common';
import { inject } from 'vitest';
import { createApp, type CreateAppOptions } from '../src/app.factory.js';
import { loadConfig, type AppConfig } from '../src/config.js';

export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    ...loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: process.env.TEST_LOG_LEVEL ?? 'silent',
      DATABASE_URL: inject('databaseUrls').app,
    }),
    ...overrides,
  };
}

export async function createTestApp(
  options: CreateAppOptions & { config?: Partial<AppConfig> } = {},
): Promise<INestApplication> {
  return createApp(testConfig(options.config), options);
}
