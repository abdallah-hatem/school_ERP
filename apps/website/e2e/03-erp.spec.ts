import { expect, test } from '@playwright/test';
import { expectClean, watch } from './support/checks';
import { settleStreams } from './support/stream';

// Every goto waits for the streamed page to settle (see support/stream.ts).
settleStreams();

/**
 * Runs in `desktop-en`. The website against the real ERP (T16): `scripts/smoke.sh` starts the API
 * with its internal listener and this run's service key, and the website with `ERP_INTERNAL_URL`
 * and the key. The school's profile comes from the seeded ERP (not the placeholders), `/health/erp`
 * reaches it, the logo is served from the website's own origin at its versioned address, and the
 * browser talks to nothing but the website.
 */

test('health: the website, and the website reaching the ERP with its key', async ({ request }) => {
  const health = await request.get('/health');
  expect(health.status()).toBe(200);
  expect(await health.json()).toEqual({ status: 'ok' });

  const erp = await request.get('/health/erp');
  expect(erp.status(), 'the website reaches the API’s internal listener with the key').toBe(200);
  expect(await erp.json()).toEqual({ status: 'ok' });
  expect(erp.headers()['cache-control']).toBe('no-store');
});

test('the school’s name comes from the ERP; its logo (if any) from the website’s own origin', async ({ page, request, baseURL }) => {
  const problems = await watch(page, baseURL!);
  await page.goto('/en/careers');
  const name = page.getByTestId('school-name');
  await expect(name).not.toBeEmpty();
  await expect(name).not.toHaveText('School name');

  const logo = page.locator('header img');
  if ((await logo.count()) > 0) {
    const src = (await logo.first().getAttribute('src')) ?? '';
    expect(src).toMatch(/^\/school-logo-[A-Za-z0-9._-]+\.png$/);
    const res = await request.get(src);
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toBe('image/png');
    expect(res.headers()['cache-control']).toContain('immutable');
  }
  expect((await request.get('/school-logo-not-the-version.png')).status()).toBe(404);
  await expectClean(page, problems);
});

test('the routes outside the pages refuse what isn’t theirs', async ({ request }) => {
  // The error tunnel forwards only reports naming the website's own DSN (404 when the build has none).
  const junk = await request.post('/error-reports', { data: '{"dsn":"https://k@evil.example.com/1"}\n{}' });
  expect([403, 404]).toContain(junk.status());
  // The debug routes are off without ERROR_TEST_ROUTES=1.
  expect((await request.get('/debug/errors/server-error')).status()).toBe(404);
});
