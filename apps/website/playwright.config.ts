import { defineConfig, devices } from '@playwright/test';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// On a machine that has ~/.config/school-erp/e2e-ci-only (the owner's, so also every Claude agent
// on it), smoke specs run on GitHub CI only (owner, 2026-11-21). Other developers run them locally.
if (process.env.GITHUB_ACTIONS !== 'true' && existsSync(join(homedir(), '.config/school-erp/e2e-ci-only'))) {
  throw new Error('On this machine smoke specs run on GitHub CI only (owner rule). Push and let CI run them.');
}

/*
 * The website's smoke specs (apps/website/e2e). `pnpm smoke` at the repo root builds and starts the
 * website after the ERP's specs and runs these in the same two projects (CI: the `Smoke (desktop-en)`
 * and `Smoke (phone-ar)` jobs). Files named `*-phone.spec.ts` run in `phone-ar`, the rest in
 * `desktop-en` — the same split as apps/web. Light theme only.
 */
// Linux Chromium's classic scrollbars take 15px; widen the desktop by the gutter as apps/web does.
const DESKTOP_WIDTH = 1440 + (process.platform === 'linux' ? 15 : 0);

export default defineConfig({
  testDir: 'e2e',
  outputDir: 'e2e/.results',
  // The careers smoke jobs, made in the ERP before any page is asked for (e2e/support/jobs.ts).
  globalSetup: './e2e/support/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [['list'], ['html', { outputFolder: 'e2e/.report', open: 'never' }]] : [['list']],
  use: {
    baseURL: process.env.BASE_URL ?? 'http://localhost:4182',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    launchOptions: process.platform === 'linux' ? { args: ['--font-render-hinting=none'] } : undefined,
  },
  projects: [
    {
      name: 'desktop-en',
      testIgnore: /phone/,
      use: { ...devices['Desktop Chrome'], viewport: { width: DESKTOP_WIDTH, height: 900 }, locale: 'en-US' },
    },
    {
      name: 'phone-ar',
      testMatch: /phone/,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true,
        locale: 'ar-EG',
      },
    },
  ],
});
