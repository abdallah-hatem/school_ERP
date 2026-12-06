import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErpError } from '@/lib/erp/erp';
import { PLACEHOLDER_SCHOOL_PROFILE, type SchoolProfile } from '@/lib/erp/school-profile';
import type { Locale } from '@/shared/i18n/config';
import { config, proxy } from './proxy';

/*
 * The page proxy: a fresh nonce CSP on every response (the render gets the same policy and nonce on
 * its request), HSTS on https, the language routing, and never a cookie. The school's default
 * language is asked for only when the address has none.
 */

const profile = vi.hoisted(() => ({
  defaultLanguage: vi.fn<(ip: string | null) => Promise<Locale>>(),
  getSchoolProfile: vi.fn<(ip: string | null) => Promise<SchoolProfile>>(),
}));
vi.mock('@/lib/erp/school-profile', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/erp/school-profile')>()),
  defaultLanguage: profile.defaultLanguage,
  getSchoolProfile: profile.getSchoolProfile,
}));

/** A school whose name must never show on a page made without its profile. */
const school: SchoolProfile = { ...PLACEHOLDER_SCHOOL_PROFILE, name: { en: 'Nile Valley School', ar: 'مدرسة وادي النيل' } };

beforeEach(() => {
  profile.defaultLanguage.mockReset();
  profile.defaultLanguage.mockResolvedValue('en');
  profile.getSchoolProfile.mockReset();
  profile.getSchoolProfile.mockResolvedValue(school);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const nonceOf = (csp: string | null) => /'nonce-([^']+)'/.exec(csp ?? '')?.[1];
const request = (path: string) => new NextRequest(`http://localhost:4182${path}`);

describe('proxy: Content-Security-Policy', () => {
  it('a page: the policy on the response, the same policy, nonce and language on the render’s request', async () => {
    const res = await proxy(request('/ar/careers'));
    const csp = res.headers.get('content-security-policy');
    expect(csp).toContain("script-src 'self' 'nonce-");
    expect(csp).toContain("connect-src 'self';");
    // NextResponse.next({ request: { headers } }) hands them over as x-middleware-request-* headers.
    expect(res.headers.get('x-middleware-request-content-security-policy')).toBe(csp);
    expect(res.headers.get('x-middleware-request-x-nonce')).toBe(nonceOf(csp));
    expect(res.headers.get('x-middleware-request-x-site-locale')).toBe('ar');
  });

  it('a new nonce for every response', async () => {
    const [a, b] = await Promise.all([proxy(request('/en/careers')), proxy(request('/en/careers'))]);
    expect(nonceOf(a.headers.get('content-security-policy'))).toBeTruthy();
    expect(nonceOf(a.headers.get('content-security-policy'))).not.toBe(nonceOf(b.headers.get('content-security-policy')));
  });

  it('GlitchTip’s origin never joins connect-src, even in a build with a browser DSN (the tunnel)', async () => {
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', 'https://key@errors.example.com/3');
    const res = await proxy(request('/en/careers'));
    expect(res.headers.get('content-security-policy')).toContain("connect-src 'self';");
    expect(res.headers.get('content-security-policy')).not.toContain('errors.example.com');
  });

  it('HSTS only when the public address is https', async () => {
    expect((await proxy(request('/en/careers'))).headers.get('strict-transport-security')).toBeNull();
    vi.stubEnv('PUBLIC_BASE_URL', 'https://careers.example.com');
    expect((await proxy(request('/en/careers'))).headers.get('strict-transport-security')).toBe('max-age=31536000');
  });
});

describe('proxy: language routing', () => {
  it('`/` → the default language’s careers page, the query kept, the policy on the redirect too', async () => {
    const res = await proxy(request('/?ref=x'));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('http://localhost:4182/en/careers?ref=x');
    expect(res.headers.get('content-security-policy')).toContain("object-src 'none'");
  });

  it('the default language comes from the school’s profile', async () => {
    profile.defaultLanguage.mockResolvedValue('ar');
    expect((await proxy(request('/'))).headers.get('location')).toBe('http://localhost:4182/ar/careers');
    expect((await proxy(request('/careers'))).headers.get('location')).toBe('http://localhost:4182/ar/careers');
  });

  it('asks for the school’s default language only for an address without one, with the visitor’s IP', async () => {
    await proxy(request('/en/careers'));
    await proxy(request('/ar/careers/abc'));
    expect(profile.defaultLanguage).not.toHaveBeenCalled();
    vi.stubEnv('TRUST_PROXY', '1'); // behind Traefik
    await proxy(new NextRequest('http://localhost:4182/wp-login.php', { headers: { 'x-forwarded-for': '41.33.2.1' } }));
    expect(profile.defaultLanguage).toHaveBeenCalledWith('41.33.2.1');
  });

  it('sets no cookie, on a page or a redirect', async () => {
    for (const path of ['/', '/en/careers', '/ar', '/en/no-such-page']) {
      expect((await proxy(request(path))).headers.get('set-cookie'), path).toBeNull();
    }
  });

  it('runs on pages, not on Next’s own files', () => {
    const matcher = new RegExp(`^${config.matcher[0]}$`);
    expect(matcher.test('/en/careers')).toBe(true);
    expect(matcher.test('/')).toBe(true);
    expect(matcher.test('/x.php')).toBe(true);
    expect(matcher.test('/_next/static/chunks/a.js')).toBe(false);
    expect(matcher.test('/favicon.ico')).toBe(false);
    expect(matcher.test('/icon.svg')).toBe(false);
    expect(matcher.test('/en/icon.svg')).toBe(true);
  });

  it('not on the routes outside the language: health, the error tunnel, the logo, the debug routes', () => {
    const matcher = new RegExp(`^${config.matcher[0]}$`);
    for (const path of ['/health', '/health/erp', '/error-reports', '/school-logo-abc123.png', '/school-logo/abc123', '/debug/errors/server-error']) {
      expect(matcher.test(path), path).toBe(false);
    }
    expect(matcher.test('/healthy')).toBe(true);
    expect(matcher.test('/health/other')).toBe(true);
    // Only those routes' own shapes: anything longer is a page (or a 404) and gets the proxy.
    for (const path of ['/school-logo-abc.png/x', '/school-logo-abc.svg', '/school-logo/a/b', '/debug/errors/a/b', '/school-logo-x']) {
      expect(matcher.test(path), path).toBe(true);
    }
  });

  it('not on the application form’s JSON routes (T18); anything else under /careers/api is a page', () => {
    const matcher = new RegExp(`^${config.matcher[0]}$`);
    for (const path of ['/careers/api/form-token', '/careers/api/jobs/ab12cd34/apply']) expect(matcher.test(path), path).toBe(false);
    for (const path of ['/careers/api/other', '/careers/api/jobs/ab12cd34', '/careers/api/jobs/a/b/apply', '/careers/x']) {
      expect(matcher.test(path), path).toBe(true);
    }
  });
});

describe('proxy: search engines (T17)', () => {
  it('leaves /sitemap.xml and /robots.txt alone (no language redirect); anything longer is a page', () => {
    const matcher = new RegExp(`^${config.matcher[0]}$`);
    expect(matcher.test('/sitemap.xml')).toBe(false);
    expect(matcher.test('/robots.txt')).toBe(false);
    expect(matcher.test('/sitemap.xml/x')).toBe(true);
    expect(matcher.test('/en/robots.txt')).toBe(true);
  });

  it('WEBSITE_NOINDEX=1: X-Robots-Tag noindex on every page and redirect; none otherwise', async () => {
    expect((await proxy(request('/en/careers'))).headers.get('x-robots-tag')).toBeNull();
    vi.stubEnv('WEBSITE_NOINDEX', '1');
    for (const path of ['/en/careers', '/', '/ar/careers/ab12cd34-x']) {
      expect((await proxy(request(path))).headers.get('x-robots-tag'), path).toBe('noindex, nofollow');
    }
  });
});

describe('proxy: careers unavailable (T19; the 500 found in T16)', () => {
  const unavailable = (reason: 'network' | 'timeout' | 'stale') => new ErpError('ERP_UNAVAILABLE', 503, { reason });

  it('a first start with the ERP down (no profile ever fetched): 503, Retry-After, noindex, a neutral header — not a 500', async () => {
    profile.getSchoolProfile.mockRejectedValue(unavailable('network'));
    const res = await proxy(request('/en/careers'));
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('60');
    expect(res.headers.get('x-robots-tag')).toBe('noindex');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    // Not handed on to a render that would throw.
    expect(res.headers.get('x-middleware-next')).toBeNull();
    const html = await res.text();
    expect(html).toContain('<html lang="en" dir="ltr">');
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).toContain('Careers are unavailable right now');
    expect(html).toContain('<span data-testid="school-name">Careers</span>');
    // "Try again" loads the same address; the language switch keeps it.
    expect(html).toContain('class="btn" href="/en/careers"');
    expect(html).toContain('href="/ar/careers"');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('Nile Valley');
  });

  it('the last profile past its hour (stale): the same 503, in the address’s language, the query kept', async () => {
    profile.getSchoolProfile.mockRejectedValue(unavailable('stale'));
    const res = await proxy(request('/ar/careers/ab12cd34-maths?page=2'));
    expect(res.status).toBe(503);
    const html = await res.text();
    expect(html).toContain('<html lang="ar" dir="rtl">');
    expect(html).toContain('صفحة الوظائف غير متاحة الآن');
    expect(html).toContain('<span data-testid="school-name">الوظائف</span>');
    expect(html).toContain('href="/en/careers/ab12cd34-maths?page=2"');
  });

  it('the 503 keeps its own policy (no script at all), with HSTS and the noindex of dev / testing', async () => {
    profile.getSchoolProfile.mockRejectedValue(unavailable('timeout'));
    vi.stubEnv('PUBLIC_BASE_URL', 'https://careers.example.com');
    vi.stubEnv('WEBSITE_NOINDEX', '1');
    const res = await proxy(request('/en/privacy'));
    expect(res.status).toBe(503);
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(res.headers.get('content-security-policy')).not.toContain('script-src');
    expect(res.headers.get('strict-transport-security')).toBe('max-age=31536000');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('HEAD: the 503 without a body', async () => {
    profile.getSchoolProfile.mockRejectedValue(unavailable('network'));
    const res = await proxy(new NextRequest('http://localhost:4182/en/careers', { method: 'HEAD' }));
    expect(res.status).toBe(503);
    expect(await res.text()).toBe('');
  });

  it('a POST goes on to its route handler, which answers for itself', async () => {
    profile.getSchoolProfile.mockRejectedValue(unavailable('network'));
    const res = await proxy(new NextRequest('http://localhost:4182/en/careers/ab12cd34-maths/apply', { method: 'POST' }));
    expect(res.headers.get('x-middleware-next')).toBe('1');
    expect(profile.getSchoolProfile).not.toHaveBeenCalled();
  });

  it('`/` with the ERP down still redirects, by the fallback language', async () => {
    profile.getSchoolProfile.mockRejectedValue(unavailable('network'));
    const res = await proxy(request('/'));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('http://localhost:4182/en/careers');
  });

  it('with a profile the page renders as usual; a bug that isn’t the ERP is left to the page', async () => {
    expect((await proxy(request('/en/careers'))).headers.get('x-middleware-next')).toBe('1');
    expect(profile.getSchoolProfile).toHaveBeenCalledWith(null);
    profile.getSchoolProfile.mockRejectedValue(new TypeError('a bug'));
    expect((await proxy(request('/en/careers'))).headers.get('x-middleware-next')).toBe('1');
    // Another ERP answer (its rate limit) is not "unavailable" either.
    profile.getSchoolProfile.mockRejectedValue(new ErpError('TOO_MANY_REQUESTS', 429, { retryAfterSeconds: 30 }));
    expect((await proxy(request('/en/careers'))).headers.get('x-middleware-next')).toBe('1');
  });
});
