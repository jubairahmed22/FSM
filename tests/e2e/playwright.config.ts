import { defineConfig, devices } from '@playwright/test';

const CI = Boolean(process.env.CI);
const WEB_URL = 'http://localhost:3000';
const API_URL = 'http://localhost:4000';

/**
 * Browser workflow tests (PRD 17.1). Runs the built API and web app; expects Postgres with
 * migrations applied (see docs/runbooks/local-setup.md). Root `pnpm build` must run first.
 */
export default defineConfig({
  testDir: './specs',
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: WEB_URL, trace: 'off' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, testIgnore: /field\./ },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /field\./ },
  ],
  webServer: [
    {
      command: 'node ../../apps/api/dist/main.js',
      url: `${API_URL}/api/v1/health/live`,
      reuseExistingServer: !CI,
      env: { PORT: '4000', LOG_LEVEL: 'warn', NODE_ENV: 'test' },
      timeout: 30_000,
    },
    {
      // Verifies uploads and makes thumbnails (PRD v1.1 C.10).
      command: 'node ../../apps/worker/dist/main.js',
      wait: { stdout: /worker started/ },
      reuseExistingServer: !CI,
      env: { LOG_LEVEL: 'info', NODE_ENV: 'test', OUTBOX_POLL_INTERVAL_MS: '200' },
      timeout: 30_000,
    },
    {
      command: 'pnpm --filter @fsm/web start',
      url: WEB_URL,
      reuseExistingServer: !CI,
      env: { API_INTERNAL_URL: API_URL },
      timeout: 60_000,
    },
  ],
});
