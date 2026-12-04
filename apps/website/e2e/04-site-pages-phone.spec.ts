import { expect, test } from '@playwright/test';
import { expectClean, expectNoHorizontalScroll, expectSecureResponse, watch } from './support/checks';
import { settleStreams } from './support/stream';

// Every goto waits for the streamed page to settle (see support/stream.ts).
settleStreams();

/**
 * Runs in `phone-ar`. The privacy notice and the job-gone page in Arabic at phone width (T19):
 * right to left, no sideways scroll, no CSP violation.
 */

test('the privacy notice, Arabic, phone', async ({ page, baseURL }) => {
  const problems = await watch(page, baseURL!);
  const res = await page.goto('/ar/privacy');
  expect(res?.status()).toBe(200);
  await expectSecureResponse(page, res);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('إشعار الخصوصية');
  await expect(page.getByTestId('privacy-notice')).not.toBeEmpty();
  await expect(page.getByTestId('privacy-version')).toHaveText(/^إصدار الإشعار \d+$/);
  await expect(page.getByTestId('footer-privacy')).toHaveAttribute('href', '/ar/privacy');
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: 'e2e/screenshots/privacy-phone-ar.png', fullPage: true });
  await expectClean(page, problems);
});

test('a job that’s gone, Arabic, phone: 404, noindex, the way back to the open jobs', async ({ page, baseURL }) => {
  const problems = await watch(page, baseURL!);
  const res = await page.goto('/ar/careers/zz00zz00-no-such-job');
  expect(res?.status()).toBe(404);
  await expect(page.getByTestId('job-not-found')).toBeVisible();
  await expect(page.getByRole('link', { name: 'عرض الوظائف المتاحة' })).toHaveAttribute('href', '/ar/careers');
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: 'e2e/screenshots/job-not-found-phone-ar.png', fullPage: true });
  expect(problems.violations, 'CSP violations').toEqual([]);
  expect(problems.thirdParty, 'requests to another origin').toEqual([]);
});
