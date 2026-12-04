import { expect, test } from '@playwright/test';
import { expectClean, expectNoHorizontalScroll, expectSecureResponse, watch } from './support/checks';
import { settleStreams } from './support/stream';

// Every goto waits for the streamed page to settle (see support/stream.ts).
settleStreams();

/**
 * Runs in `desktop-en`. The site's own pages (T19): the privacy notice (the ERP's current version,
 * linked from every page's footer), the spec's first address for it, the language switch keeping
 * the page, and the 404s carrying `noindex`. The 503 "careers unavailable" needs the ERP down, which
 * a smoke run can't do: unit tests cover it (`proxy.test.ts`, `status-document.test.ts`).
 */

test('the privacy notice: linked from the footer, its text and version, the language switch keeps the page', async ({ page, baseURL }) => {
  const problems = await watch(page, baseURL!);
  const res = await page.goto('/en/privacy');
  expect(res?.status()).toBe(200);
  await expectSecureResponse(page, res);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Privacy notice');
  await expect(page.getByTestId('privacy-notice')).not.toBeEmpty();
  await expect(page.getByTestId('privacy-version')).toHaveText(/^Notice version \d+$/);
  await expect(page.getByRole('link', { name: 'All jobs' })).toHaveAttribute('href', '/en/careers');
  await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  await expect(page.getByTestId('footer-privacy')).toHaveAttribute('href', '/en/privacy');
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: 'e2e/screenshots/privacy-desktop-en.png', fullPage: true });

  await page.getByTestId('language-switch').click();
  await expect(page).toHaveURL(/\/ar\/privacy$/);
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('إشعار الخصوصية');

  await expectClean(page, problems);
});

test('the spec’s first address for the notice redirects to it', async ({ request }) => {
  const res = await request.get('/en/careers/privacy?ref=footer', { maxRedirects: 0 });
  expect(res.status()).toBe(308);
  expect(res.headers()['location']).toMatch(/^(https?:\/\/[^/]+)?\/en\/privacy\?ref=footer$/);
});

test('the 404 pages are noindex; the language switch keeps the address', async ({ page, baseURL }) => {
  const problems = await watch(page, baseURL!);
  for (const [path, testId] of [
    ['/en/no-such-page', 'not-found'],
    ['/en/careers/zz00zz00-no-such-job', 'job-not-found'],
  ] as const) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
    await expect(page.getByTestId(testId)).toBeVisible();
    await expect(page.locator('meta[name="robots"][content*="noindex"]').first()).toBeAttached();
    await expect(page.getByTestId('language-switch')).toHaveAttribute('href', path.replace('/en/', '/ar/'));
  }
  // The browser logs a 404 document itself as a console error; the rest must be clean.
  expect(problems.violations, 'CSP violations').toEqual([]);
  expect(problems.thirdParty, 'requests to another origin').toEqual([]);
});
