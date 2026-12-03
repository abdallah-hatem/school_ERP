import { expect, test } from '@playwright/test';
import { expectClean, expectNoHorizontalScroll, expectSecureResponse, watch } from './support/checks';
import { settleStreams } from './support/stream';

// Every goto waits for the streamed page to settle (see support/stream.ts).
settleStreams();

/**
 * Runs in `desktop-en`. The careers page (a placeholder until T17) in English at desktop width:
 * `/` lands on it, it carries the nonce CSP and the security headers, renders A1's shell (the
 * school's name from the profile, the language switch) with no sideways scroll, and loads with no
 * CSP violation, console error, cookie or request to another origin.
 */

test('careers page, English, desktop: language routing, headers, no scroll, no CSP violation', async ({ page, baseURL }) => {
  const problems = await watch(page, baseURL!);

  // `/` goes to the default language's careers page.
  await page.goto('/');
  await expect(page).toHaveURL(/\/en\/careers$/);

  const res = await page.goto('/en/careers');
  expect(res?.status()).toBe(200);
  await expectSecureResponse(page, res);

  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Join our team');
  await expect(page.getByTestId('school-name')).not.toBeEmpty();
  // No jobs: the empty card alone says so (no "0 open positions" heading above it).
  await expect(page.getByTestId('careers-empty')).toBeVisible();
  await expect(page.getByTestId('careers-count')).toHaveCount(0);
  // A1's faces load from this origin (next/font, font-src 'self').
  const loadedFaces = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter((f) => f.status === 'loaded').length;
  });
  expect(loadedFaces).toBeGreaterThan(0);

  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: 'e2e/screenshots/careers-desktop-en.png', fullPage: true });

  // The language switch keeps the page.
  await page.getByTestId('language-switch').click();
  await expect(page).toHaveURL(/\/ar\/careers$/);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');

  await expectClean(page, problems);
});

test('an unknown address answers 404 with the not-found page under the same policy', async ({ page, baseURL }) => {
  const problems = await watch(page, baseURL!);
  const res = await page.goto('/en/no-such-page');
  expect(res?.status()).toBe(404);
  await expectSecureResponse(page, res);
  await expect(page.getByTestId('not-found')).toBeVisible();
  await expectNoHorizontalScroll(page);
  // The browser logs the 404 document itself as a console error; the rest must be clean.
  expect(problems.violations, 'CSP violations').toEqual([]);
  expect(problems.thirdParty, 'requests to another origin').toEqual([]);
});

test('the favicon is the site’s own icon, not a page', async ({ request }) => {
  const res = await request.get('/favicon.ico');
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toMatch(/^image\//);
});
