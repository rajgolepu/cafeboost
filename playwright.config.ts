import { defineConfig, devices } from '@playwright/test';
import { config as loadEnv } from 'dotenv';
import { existsSync } from 'node:fs';

/**
 * E2E credentials.
 *
 * 2026-09-28 audit fix: this file used `import 'dotenv/config'`, which only
 * ever loads `.env`. The credentials actually live in `.env.e2e` (see
 * .env.e2e.example and the gitignore), so `E2E_CUSTOMER_PHONE` /
 * `E2E_OWNER_EMAIL` / `E2E_TARGET_CAFE` were always undefined and
 * live-order-lifecycle.spec.ts — the single highest-value spec, the full
 * customer → owner order lifecycle — SILENTLY SKIPPED everywhere, including
 * CI. It reported as a pass while asserting nothing.
 *
 * Load `.env.e2e` first, then let `.env` fill any gaps. Real environment
 * variables always win so CI secrets override both files.
 */
for (const file of ['.env.e2e', '.env']) {
  if (existsSync(file)) loadEnv({ path: file, override: false });
}

/**
 * See https://playwright.dev/docs/test-configuration.
 */
export default defineConfig({
  testDir: './src/test/e2e',
  /* Run tests in files in parallel */
  fullyParallel: true,
  timeout: 60000,
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,
  /* Retry on CI only */
  retries: process.env.CI ? 2 : 0,
  /* Opt out of parallel tests on CI. */
  workers: process.env.CI ? 1 : undefined,
  /* Reporter to use. See https://playwright.dev/docs/test-reporters */
  reporter: 'list',
  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    /* Base URL to use in actions like `await page.goto('/')`. */
    baseURL: 'http://localhost:8080',

    /* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },

  /* Configure projects for major browsers */
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],

  /* Run your local dev server before starting the tests */
  webServer: {
    command: 'npm run dev -- --port 8080',
    url: 'http://localhost:8080',
    reuseExistingServer: !process.env.CI,
    timeout: 120000,
  },
});
