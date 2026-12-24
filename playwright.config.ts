import { defineConfig, devices } from '@playwright/test';

const apiEnv = {
  NODE_ENV: 'test',
  API_HOST: '127.0.0.1',
  API_PORT: '3001',
  DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://whrep:whrep@localhost:5432/whrep',
  REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379',
  SESSION_SECRET: process.env.SESSION_SECRET ?? 'e2e-session-secret-minimum-32-characters',
  CSRF_SECRET: process.env.CSRF_SECRET ?? 'e2e-csrf-secret-minimum-32-characters',
  COOKIE_SECURE: 'false',
  EMAIL_PROVIDER: 'noop',
  STAFF_APP_URL: 'http://127.0.0.1:5173',
  PORTAL_APP_URL: 'http://127.0.0.1:5174',
  S3_ENDPOINT: 'http://127.0.0.1:9000',
  S3_REGION: 'us-east-1',
  S3_BUCKET: 'whrep-e2e',
  S3_ACCESS_KEY_ID: 'minioadmin',
  S3_SECRET_ACCESS_KEY: 'minioadmin',
  S3_FORCE_PATH_STYLE: 'true',
};

export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/global-setup.ts',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://127.0.0.1:5173',
    trace: 'on-first-retry',
  },
  webServer: [
    {
      command: 'pnpm --filter @whrep/api start',
      url: 'http://127.0.0.1:3001/api/v1/health/live',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: apiEnv,
    },
    {
      command: 'pnpm --filter @whrep/staff-web dev --host 127.0.0.1 --port 5173 --strictPort',
      url: 'http://127.0.0.1:5173',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: 'pnpm --filter @whrep/customer-portal dev --host 127.0.0.1 --port 5174 --strictPort',
      url: 'http://127.0.0.1:5174',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});