import { scrubBreadcrumb, scrubEvent } from '@school-erp/shared/error-tracking';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  debugRoutesEnabled,
  errorTrackingUser,
  signedInUserProcessor,
  errorTrackingOrigin,
  errorTrackingSettings,
  initErrorTracking,
  serverErrorTrackingEnv,
} from './error-tracking';
import { contentSecurityPolicy } from '../security/security-headers';

const DSN = 'https://key@glitchtip.example.test/2';

describe('web error tracking (docs/ERROR_TRACKING.md)', () => {
  it('off without a DSN: init is never called', () => {
    const sdk = { init: vi.fn() };
    expect(initErrorTracking(sdk, {})).toBe(false);
    expect(initErrorTracking(sdk, { dsn: '  ', environment: 'dev' })).toBe(false);
    expect(sdk.init).not.toHaveBeenCalled();
    expect(errorTrackingSettings({ environment: 'dev' })).toBeNull();
  });

  it('with a DSN: initialised with the scrubber, the environment and the release', () => {
    const sdk = { init: vi.fn() };
    expect(initErrorTracking(sdk, { dsn: DSN, environment: 'dev', release: 'abc123' })).toBe(true);
    const options = sdk.init.mock.calls[0]![0] as Record<string, unknown>;
    expect(options).toMatchObject({ dsn: DSN, environment: 'dev', release: 'abc123', dataCollection: { userInfo: false, cookies: false } });
    expect(options.beforeSend).toBe(scrubEvent);
    expect(options.beforeBreadcrumb).toBe(scrubBreadcrumb);
    expect(options).toMatchObject({ tracesSampleRate: 0, tracePropagationTargets: [], defaultIntegrations: false });
  });

  it('extra options can never replace the scrubber', () => {
    const sdk = { init: vi.fn() };
    initErrorTracking(sdk, { dsn: DSN }, { beforeSend: (e: unknown) => e, dataCollection: { userInfo: true } });
    const options = sdk.init.mock.calls[0]![0] as Record<string, unknown>;
    expect(options.beforeSend).toBe(scrubEvent);
    expect(options.dataCollection).toMatchObject({ userInfo: false });
  });

  it('the server reads its own env first, the public build-time values as fallback', () => {
    expect(serverErrorTrackingEnv({ SENTRY_DSN: 'a', NEXT_PUBLIC_SENTRY_DSN: 'b', NEXT_PUBLIC_SENTRY_ENVIRONMENT: 'dev' })).toEqual({
      dsn: 'a',
      environment: 'dev',
      release: undefined,
    });
  });

  it('refuses to start with ERROR_TEST_ROUTES=1 on prod (and testing, or an unnamed environment)', () => {
    expect(() => debugRoutesEnabled({ ERROR_TEST_ROUTES: '1', SENTRY_ENVIRONMENT: 'prod' })).toThrow(/ERROR_TEST_ROUTES/);
    expect(() => debugRoutesEnabled({ ERROR_TEST_ROUTES: '1', NEXT_PUBLIC_SENTRY_ENVIRONMENT: 'testing' })).toThrow();
    expect(() => debugRoutesEnabled({ ERROR_TEST_ROUTES: '1' })).toThrow();
    expect(debugRoutesEnabled({ ERROR_TEST_ROUTES: '1', SENTRY_ENVIRONMENT: 'dev' })).toBe(true);
  });

  it('the debug page is off without the flag', () => {
    expect(debugRoutesEnabled({})).toBe(false);
    expect(debugRoutesEnabled({ ERROR_TEST_ROUTES: '0', SENTRY_ENVIRONMENT: 'prod' })).toBe(false);
  });

  it("the browser may post to GlitchTip's origin only when a DSN is set (CSP connect-src)", () => {
    expect(errorTrackingOrigin(DSN)).toBe('https://glitchtip.example.test');
    expect(errorTrackingOrigin(undefined)).toBeNull();
    const on = contentSecurityPolicy({ nonce: 'n', dev: false, apiOrigin: null, errorTrackingOrigin: errorTrackingOrigin(DSN) });
    expect(on).toContain("connect-src 'self' https://glitchtip.example.test;");
    expect(contentSecurityPolicy({ nonce: 'n', dev: false, apiOrigin: null })).toContain("connect-src 'self';");
  });

  /*
   * Guard: the SDK is never initialised without the scrubber. The only `.init(` of a Sentry SDK in
   * src/ is in `initErrorTracking`, which merges `errorTrackingOptions` last and checks the result.
   */
  it('guard: no Sentry SDK is initialised outside initErrorTracking (with the scrubber)', () => {
    const src = join(dirname(fileURLToPath(import.meta.url)), '../..');
    const files = (function walk(dir: string): string[] {
      return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
      );
    })(src);
    const initialising = files.filter((f) => /\.init\(/.test(readFileSync(f, 'utf8')) && /sentry|\bsdk\b/i.test(readFileSync(f, 'utf8')));
    expect(initialising.map((f) => relative(src, f))).toEqual(['lib/error-tracking/error-tracking.ts']);
    const text = readFileSync(initialising[0]!, 'utf8');
    expect(text).toMatch(/\{ \.\.\.extra, \.\.\.errorTrackingOptions\(settings\) \}/);
    expect(text).toMatch(/assertScrubbed\(options\);\s*sdk\.init\(/);
    // Everything else goes through initErrorTracking.
    for (const f of files.filter((f) => /from '@sentry\/|import\('@sentry\//.test(readFileSync(f, 'utf8')))) {
      expect(readFileSync(f, 'utf8'), relative(src, f)).toMatch(/initErrorTracking\(|captureBoundaryError|captureRequestError/);
    }
  });
});

describe('who hit a browser error (docs/ERROR_TRACKING.md)', () => {
  it('the web server answers the id and role keys only', () => {
    const session = { id: 'u-1', name: 'Mona Adel', email: 'mona@example.com', roles: [{ key: 'system_admin', nameEn: 'System admin' }] };
    expect(errorTrackingUser(session)).toEqual({ id: 'u-1', roles: ['system_admin'] });
    expect(errorTrackingUser(null)).toBeNull();
  });

  it('an event gets user { id } and the roles tag, and nothing else about the user', async () => {
    const add = signedInUserProcessor(() => Promise.resolve({ id: 'u-1', roles: ['system_admin'] }));
    const event = await add({ user: { id: 'old', email: 'x@example.com', ip_address: '1.2.3.4' }, tags: { route: 'r' } });
    expect(event.user).toEqual({ id: 'u-1' });
    expect(event.tags).toEqual({ route: 'r', user_roles: 'system_admin' });
  });

  it('sign-out clears it: signed out, the event carries no user', async () => {
    let user: { id: string; roles: string[] } | null = { id: 'u-1', roles: ['system_admin'] };
    const add = signedInUserProcessor(() => Promise.resolve(user));
    expect((await add({} as { user?: unknown })).user).toEqual({ id: 'u-1' });
    user = null; // signed out
    const after = await add({ user: { id: 'u-1' } } as { user?: unknown; tags?: Record<string, unknown> });
    expect(after).not.toHaveProperty('user');
    expect(after.tags ?? {}).not.toHaveProperty('user_roles');
  });

  it('a failed lookup leaves the event without a user, and never throws', async () => {
    const add = signedInUserProcessor(() => Promise.reject(new Error('offline')));
    await expect(add({ user: { id: 'u-1' } })).resolves.not.toHaveProperty('user');
  });
});
