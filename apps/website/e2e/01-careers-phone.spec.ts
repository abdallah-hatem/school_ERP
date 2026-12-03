import { expect, test } from '@playwright/test';
import { expectClean, expectNoHorizontalScroll, expectSecureResponse, watch } from './support/checks';
import { settleStreams } from './support/stream';

// Every goto waits for the streamed page to settle (see support/stream.ts).
settleStreams();

/**
 * Runs in `phone-ar`. The careers page in Arabic at phone width (390px): right-to-left, A1's Arabic
 * faces, no sideways scroll, and no CSP violation, console error, cookie or request to another
 * origin.
 */

test('careers page, Arabic, phone: RTL, no scroll, no CSP violation', async ({ page, baseURL }) => {
  const problems = await watch(page, baseURL!);

  const res = await page.goto('/ar/careers');
  expect(res?.status()).toBe(200);
  await expectSecureResponse(page, res);

  await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('انضم إلى فريقنا');
  await expect(page.getByTestId('school-name')).not.toBeEmpty();
  // No jobs: the empty card alone says so (no count heading repeating it).
  await expect(page.getByTestId('careers-empty')).toBeVisible();
  await expect(page.getByTestId('careers-count')).toHaveCount(0);
  // A1's faces load from this origin (next/font, font-src 'self').
  const loadedFaces = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter((f) => f.status === 'loaded').length;
  });
  expect(loadedFaces).toBeGreaterThan(0);

  // The header's start is on the right in RTL: the language switch sits left of the school's name.
  const name = await page.getByTestId('school-name').boundingBox();
  const lang = await page.getByTestId('language-switch').boundingBox();
  expect(lang!.x).toBeLessThan(name!.x);

  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: 'e2e/screenshots/careers-phone-ar.png', fullPage: true });

  await page.getByTestId('language-switch').click();
  await expect(page).toHaveURL(/\/en\/careers$/);
  await expectNoHorizontalScroll(page);

  await expectClean(page, problems);
});
