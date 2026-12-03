import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PLACEHOLDER_SCHOOL_PROFILE, setSchoolProfileSource, stubSchoolProfileSource } from '@/lib/school-profile';
import { config, proxy } from './proxy';

/*
 * The page proxy: a fresh nonce CSP on every response (the render gets the same policy and nonce on
 * its request), HSTS on https, the language routing, and never a cookie.
 */

afterEach(() => {
  vi.unstubAllEnvs();
  setSchoolProfileSource(stubSchoolProfileSource);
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

  it('GlitchTip’s origin joins connect-src only in a build with a browser DSN', async () => {
    vi.stubEnv('NEXT_PUBLIC_SENTRY_DSN', 'https://key@errors.example.com/3');
    const res = await proxy(request('/en/careers'));
    expect(res.headers.get('content-security-policy')).toContain("connect-src 'self' https://errors.example.com");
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
    setSchoolProfileSource({ load: async () => ({ ...PLACEHOLDER_SCHOOL_PROFILE, defaultLanguage: 'ar' }) });
    expect((await proxy(request('/'))).headers.get('location')).toBe('http://localhost:4182/ar/careers');
    expect((await proxy(request('/careers'))).headers.get('location')).toBe('http://localhost:4182/ar/careers');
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
});
