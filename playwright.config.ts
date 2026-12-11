import { defineConfig } from '@playwright/test';

/**
 * End-to-end tests drive the real app (API + worker + Vite) against the local dev database.
 * Start them first:  npm run seed:demo -- --reset && npm run dev
 * They mutate competition state (rounds are started and ended), so reset before re-running.
 */
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 120_000,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5173',
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
  },
});
