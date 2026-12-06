import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scrubEvent } from '@school-erp/shared/error-tracking';
import { describe, expect, it, vi } from 'vitest';
import {
  browserInitExtras,
  captureServerError,
  captureServerMessage,
  ERROR_TUNNEL_PATH,
  errorTrackingSettings,
  initErrorTracking,
  serverErrorTrackingEnv,
  setServerMessageCapture,
} from './error-tracking';

/*
 * The website's error tracking (docs/ERROR_TRACKING.md): the shared opt-in setup, off without a DSN,
 * every event through the shared scrubber, and no SDK initialised any other way.
 */

describe('error tracking settings', () => {
  it('off without a DSN (unset or blank): nothing is initialised', () => {
    const sdk = { init: vi.fn() };
    expect(errorTrackingSettings({})).toBeNull();
    expect(errorTrackingSettings({ dsn: '  ' })).toBeNull();
    expect(initErrorTracking(sdk, { dsn: '' })).toBe(false);
    expect(sdk.init).not.toHaveBeenCalled();
  });

  it('on with a DSN: the shared options, the scrubber as beforeSend, no default integrations', () => {
    const sdk = { init: vi.fn() };
    expect(initErrorTracking(sdk, { dsn: 'https://k@errors.example.com/4', environment: 'dev', release: 'abc' })).toBe(true);
    const options = sdk.init.mock.calls[0]![0] as Record<string, unknown>;
    expect(options).toMatchObject({ dsn: 'https://k@errors.example.com/4', environment: 'dev', release: 'abc', defaultIntegrations: false, tracesSampleRate: 0 });
    expect(options.beforeSend).toBe(scrubEvent);
  });

  it('extras can’t replace the scrubber', () => {
    const sdk = { init: vi.fn() };
    initErrorTracking(sdk, { dsn: 'https://k@errors.example.com/4' }, { beforeSend: (e: unknown) => e, defaultIntegrations: true });
    const options = sdk.init.mock.calls[0]![0] as Record<string, unknown>;
    expect(options.beforeSend).toBe(scrubEvent);
    expect(options.defaultIntegrations).toBe(false);
  });

  it('an unknown environment name counts as local', () => {
    expect(errorTrackingSettings({ dsn: 'https://k@e.example.com/1', environment: 'staging' })?.environment).toBe('local');
  });

  it('the server reads its own values first, the public build-time ones as fallback', () => {
    expect(serverErrorTrackingEnv({ NEXT_PUBLIC_SENTRY_DSN: 'a', SENTRY_DSN: 'b' }).dsn).toBe('b');
    expect(serverErrorTrackingEnv({ NEXT_PUBLIC_SENTRY_DSN: 'a' }).dsn).toBe('a');
  });

  it('the browser sends its reports through the website’s own origin (the tunnel), never to GlitchTip', () => {
    // Any integration the shared list asks for exists on this stand-in SDK.
    const sdk = new Proxy({}, { get: () => () => ({}) }) as Record<string, unknown>;
    const extras = browserInitExtras(sdk);
    expect(extras.tunnel).toBe(ERROR_TUNNEL_PATH);
    expect(ERROR_TUNNEL_PATH).toMatch(/^\/[a-z-]+$/);
  });

  it('a server error is tagged with the route template and the digest, never the raw path', () => {
    const tags: Record<string, string>[] = [];
    const api = { withScope: (cb: (s: { setTags(t: Record<string, string>): void }) => void) => cb({ setTags: (t) => tags.push(t) }), captureException: vi.fn() };
    const err = Object.assign(new Error('boom'), { digest: '123' });
    expect(captureServerError(api, err, { method: 'GET' }, { routePath: '/[locale]/careers', routeType: 'render' })).toBe(true);
    expect(tags).toEqual([{ route: '/[locale]/careers', route_type: 'render', method: 'GET', reference: '123' }]);
    expect(api.captureException).toHaveBeenCalledWith(err);
  });

  it('a server message (the ERP unavailable) is reported only when tracking set its capture; never throws', () => {
    setServerMessageCapture(null);
    expect(captureServerMessage('ERP unavailable: timeout', { erp_reason: 'timeout' })).toBe(false);
    const seen: [string, Record<string, string>][] = [];
    setServerMessageCapture((m, t) => seen.push([m, t]));
    expect(captureServerMessage('ERP unavailable: timeout', { erp_reason: 'timeout' })).toBe(true);
    expect(seen).toEqual([['ERP unavailable: timeout', { erp_reason: 'timeout' }]]);
    setServerMessageCapture(() => {
      throw new Error('sdk broken');
    });
    expect(captureServerMessage('x', {})).toBe(false);
    setServerMessageCapture(null);
  });

  it('guard: no Sentry SDK is initialised outside initErrorTracking (with the scrubber)', () => {
    const src = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
    const files = (function walk(dir: string): string[] {
      return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
      );
    })(src);
    const read = (f: string) => readFileSync(f, 'utf8');
    const initialising = files.filter((f) => /\.init\(/.test(read(f)) && /sentry|\bsdk\b/i.test(read(f)));
    expect(initialising.map((f) => relative(src, f))).toEqual(['lib/error-tracking/error-tracking.ts']);
    expect(read(initialising[0]!)).toMatch(/assertScrubbed\(options\);\s*sdk\.init\(/);
    for (const f of files.filter((f) => /from '@sentry\/|import\('@sentry\//.test(read(f)))) {
      expect(read(f), relative(src, f)).toMatch(/initErrorTracking\(/);
    }
  });
});
