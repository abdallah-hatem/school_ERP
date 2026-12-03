import { expect, test } from '@playwright/test';
import { settleStreams } from './support/stream';

// Every goto waits for the streamed page to settle (see support/stream.ts).
settleStreams();

/**
 * Runs in `desktop-en`. Error tracking never changes the website (docs/ERROR_TRACKING.md), as for
 * the ERP's `36-error-tracking-no-effect`. CI runs every smoke spec twice — without a DSN, and with
 * one pointing at an address that refuses every connection ("GlitchTip down", baked into the
 * website's build too) — and this pins what a DSN must never add: no `Server-Timing`,
 * `sentry-trace` or `baggage` header on a page's response, nor on any request the browser makes
 * (pages, RSC navigations, prefetches). Without a DSN it holds trivially; in the down run it is the
 * guard.
 */

const TRACE_HEADERS = /^(server-timing|sentry-trace|baggage)$/i;

function traceHeaders(headers: Record<string, string>): string[] {
  return Object.keys(headers).filter((name) => TRACE_HEADERS.test(name));
}

test('no tracing header on any page response or any request the browser makes', async ({ page }) => {
  const requests: { method: string; url: string; headers: Record<string, string> }[] = [];
  page.on('request', (r) => requests.push({ method: r.method(), url: r.url(), headers: r.headers() }));

  for (const path of ['/en/careers', '/ar/careers', '/en/no-such-page']) {
    const res = await page.goto(path);
    expect(traceHeaders(res?.headers() ?? {}), `${path} response`).toEqual([]);
  }
  // A client-side navigation (an RSC request) too: the language switch.
  await page.goto('/en/careers');
  await page.getByTestId('language-switch').click();
  await expect(page).toHaveURL(/\/ar\/careers$/);

  const own = requests.filter((r) => new URL(r.url).origin === new URL(page.url()).origin);
  expect(own.length).toBeGreaterThan(3);
  const tagged = own
    .map((r) => ({ r, found: traceHeaders(r.headers) }))
    .filter(({ found }) => found.length > 0)
    .map(({ r, found }) => `${r.method} ${new URL(r.url).pathname}: ${found.join(', ')}`);
  expect(tagged).toEqual([]);
});
