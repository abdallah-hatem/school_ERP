import { expect, type Page, type Response } from '@playwright/test';
import { expectNoRawKeys } from './raw-keys';

/** What a page did that it shouldn't: CSP violations, console errors, requests to another origin. */
export interface Problems {
  violations: string[];
  errors: string[];
  thirdParty: string[];
}

/**
 * Starts watching a page before its first script: `securitypolicyviolation` events, console errors,
 * uncaught errors, and every request that leaves the site's own origin (the website talks to no one
 * else — docs/ARCHITECTURE.md → Public website).
 */
export async function watch(page: Page, baseURL: string): Promise<Problems> {
  const problems: Problems = { violations: [], errors: [], thirdParty: [] };
  const origin = new URL(baseURL).origin;
  await page.exposeFunction('__cspViolation', (text: string) => problems.violations.push(text));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      const report = (window as unknown as { __cspViolation: (t: string) => void }).__cspViolation;
      void report(`${e.violatedDirective} blocked ${e.blockedURI || 'inline'} on ${location.pathname}`);
    });
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') problems.errors.push(`${page.url()}: ${msg.text()}`);
  });
  page.on('pageerror', (err) => problems.errors.push(`${page.url()}: ${err.message}`));
  page.on('request', (req) => {
    const url = req.url();
    if (/^(data|blob):/.test(url)) return;
    if (new URL(url).origin !== origin) problems.thirdParty.push(url);
  });
  return problems;
}

/** The page's response carries the nonce CSP and the static security headers, and sets no cookie. */
export async function expectSecureResponse(page: Page, res: Response | null): Promise<void> {
  expect(res, 'a response').toBeTruthy();
  const headers = res!.headers();
  const csp = headers['content-security-policy'];
  expect(csp, 'Content-Security-Policy header').toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
  expect(csp).toContain("connect-src 'self'");
  expect(csp).toContain("form-action 'self'");
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toContain("object-src 'none'");
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
  expect(headers['permissions-policy']).toContain('camera=()');
  expect(headers['set-cookie'], 'no cookie').toBeUndefined();
  // Every script in the server's HTML (Next's own, the streamed reveal) carries this response's
  // nonce. Only the initial HTML: chunks loaded later (Turbopack's async chunks) come in through a
  // nonce-less <script> that 'strict-dynamic' rightly trusts — the securitypolicyviolation watch is
  // the guard for those.
  const nonce = /'nonce-([^']+)'/.exec(csp ?? '')?.[1];
  const tags = (await res!.text()).match(/<script\b[^>]*>/gi) ?? [];
  expect(tags.length, 'scripts in the HTML').toBeGreaterThan(0);
  const without = tags.filter((tag) => /\bnonce="([^"]*)"/.exec(tag)?.[1] !== nonce);
  expect(without, 'scripts in the HTML without the response nonce').toEqual([]);
}

/** Nothing on the page is wider than the window (no sideways scroll), in either direction. */
export async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const sizes = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
    body: document.body.scrollWidth,
  }));
  expect(sizes.scroll, `page scroll width ${sizes.scroll} > ${sizes.client}`).toBeLessThanOrEqual(sizes.client);
  expect(sizes.body, `body scroll width ${sizes.body} > ${sizes.client}`).toBeLessThanOrEqual(sizes.client);
}

/** After the checks: no CSP violation, no console error, no request to another origin, no cookie. */
export async function expectClean(page: Page, problems: Problems): Promise<void> {
  expect(problems.violations, 'CSP violations').toEqual([]);
  expect(problems.errors, 'console errors').toEqual([]);
  expect(problems.thirdParty, 'requests to another origin').toEqual([]);
  expect(await page.context().cookies(), 'cookies').toEqual([]);
  await expectNoRawKeys(page);
}
