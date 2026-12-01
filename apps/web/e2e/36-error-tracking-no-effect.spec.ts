import { expect, test, type Request } from '@playwright/test';
import { settleStreams } from './support/stream';
import { signIn } from './support/ui';

// Every goto waits for the streamed page to settle (see support/stream.ts).
settleStreams();

/**
 * Runs in the `desktop-en` project. Error tracking never changes the app (owner, 2026-12-01;
 * docs/ERROR_TRACKING.md). CI runs every smoke spec twice — without a DSN, and with one pointing at
 * an address that refuses every connection ("GlitchTip down") — and this spec pins what a DSN must
 * never add: no `Server-Timing`, `sentry-trace` or `baggage` header on a page's response, and none
 * on any request the browser makes (pages, server actions such as sign-in, RSC navigations,
 * prefetches). In the run without a DSN it holds trivially; in the down run it is the guard.
 */

const locale = 'en' as const;
const TRACE_HEADERS = /^(server-timing|sentry-trace|baggage)$/i;

function traceHeaders(headers: Record<string, string>): string[] {
  return Object.keys(headers).filter((name) => TRACE_HEADERS.test(name));
}

test('no tracing header on any response or any request the browser makes', async ({ page }) => {
  const requests: Request[] = [];
  page.on('request', (r) => requests.push(r));

  const login = await page.goto(`/${locale}/login`);
  expect(traceHeaders(login?.headers() ?? {}), 'login response').toEqual([]);

  await signIn(page, locale);
  for (const path of ['', '/employees', '/penalties']) {
    const res = await page.goto(`/${locale}${path}`);
    expect(res?.status(), path || '/').toBeLessThan(400);
    expect(traceHeaders(res?.headers() ?? {}), `${path || '/'} response`).toEqual([]);
  }
  // A client-side navigation (an RSC request) too.
  await page.getByRole('link', { name: /employees/i }).first().click();
  await expect(page).toHaveURL(/\/employees/);

  // Our own origin only: what the app's pages, actions and navigations send.
  const own = requests.filter((r) => new URL(r.url()).origin === new URL(page.url()).origin);
  expect(own.length).toBeGreaterThan(5);
  const tagged = [];
  for (const r of own) {
    const found = traceHeaders(await r.allHeaders());
    if (found.length) tagged.push(`${r.method()} ${new URL(r.url()).pathname}: ${found.join(', ')}`);
  }
  expect(tagged).toEqual([]);
});
