import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { scrubBreadcrumb, scrubEvent } from '@school-erp/shared/error-tracking';
import {
  errorTrackingEnabled,
  initErrorTracking,
  isReportedStatus,
  reportError,
  resetErrorTracking,
  routeTemplateOf,
  type ErrorTrackingSdk,
} from './error-tracking';

function fakeSdk() {
  return {
    init: jest.fn(),
    withScope: jest.fn((fn: (scope: unknown) => unknown) => fn({ setTags: jest.fn(), setUser: jest.fn() })),
    captureException: jest.fn(),
  };
}

describe('error tracking (API)', () => {
  afterEach(() => resetErrorTracking());

  it('off without a DSN: init is never called and nothing is sent', () => {
    const sdk = fakeSdk();
    expect(initErrorTracking({ dsn: null, environment: 'dev', release: 'abc' }, sdk as unknown as ErrorTrackingSdk)).toBe(false);
    reportError(new Error('boom'), { tags: {} });
    expect(sdk.init).not.toHaveBeenCalled();
    expect(sdk.withScope).not.toHaveBeenCalled();
    expect(sdk.captureException).not.toHaveBeenCalled();
    expect(errorTrackingEnabled()).toBe(false);
  });

  it('with a DSN: initialised once with the scrubber, the environment and the release', () => {
    const sdk = fakeSdk();
    initErrorTracking({ dsn: 'https://k@gt.example.test/1', environment: 'dev', release: 'abc123' }, sdk as unknown as ErrorTrackingSdk);
    expect(sdk.init).toHaveBeenCalledTimes(1);
    const options = sdk.init.mock.calls[0]![0] as Record<string, unknown>;
    expect(options).toMatchObject({
      environment: 'dev',
      release: 'abc123',
      serverName: 'dev',
      defaultIntegrations: false,
      tracesSampleRate: 0,
      tracePropagationTargets: [],
      skipOpenTelemetrySetup: true,
      registerEsmLoaderHooks: false,
      dataCollection: { userInfo: false, cookies: false, urlQueryParams: false, stackFrameVariables: false },
    });
    expect(options.beforeSend).toBe(scrubEvent);
    expect(options.beforeBreadcrumb).toBe(scrubBreadcrumb);
  });

  it('off without a DSN: the SDK module is never even loaded', () => {
    let loads = 0;
    jest.isolateModules(() => {
      jest.doMock('@sentry/node', () => {
        loads += 1;
        throw new Error('@sentry/node was loaded');
      });
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- a fresh copy of the module after jest.doMock, which import can't give
      const fresh = require('./error-tracking') as typeof import('./error-tracking');
      expect(fresh.initErrorTracking({ dsn: null, environment: 'dev', release: undefined })).toBe(false);
      expect(loads).toBe(0);
      // With a DSN it is loaded; a broken SDK leaves tracking off instead of failing the start.
      expect(fresh.initErrorTracking({ dsn: 'https://k@gt.example.test/1', environment: 'dev', release: undefined })).toBe(false);
      expect(loads).toBe(1);
      expect(fresh.errorTrackingEnabled()).toBe(false);
    });
  });

  it('a failing SDK never throws into the caller', () => {
    const sdk = fakeSdk();
    sdk.captureException.mockImplementation(() => {
      throw new Error('transport broken');
    });
    initErrorTracking({ dsn: 'https://k@gt.example.test/1', environment: 'dev', release: undefined }, sdk as unknown as ErrorTrackingSdk);
    expect(() => reportError(new Error('boom'), { tags: {} })).not.toThrow();
  });

  it('only 5xx is reported', () => {
    expect([400, 401, 403, 404, 409, 413, 429].map(isReportedStatus)).toEqual(Array(7).fill(false));
    expect([500, 502, 503].map(isReportedStatus)).toEqual([true, true, true]);
  });

  it('the route is the template, never the raw URL', () => {
    expect(routeTemplateOf({ baseUrl: '', route: { path: '/hr/employees/:id' } })).toBe('/hr/employees/:id');
    expect(routeTemplateOf({})).toBe('unmatched');
  });

  /*
   * Guard: the SDK is never initialised without the scrubber. The only `init(` of a Sentry SDK in
   * src/ is the one above, which builds its options with `errorTrackingOptions` and checks them
   * with `assertScrubbed`.
   */
  it('guard: no Sentry SDK is initialised outside initErrorTracking (with the scrubber)', () => {
    const src = join(__dirname, '..', '..');
    const files = (function walk(dir: string): string[] {
      return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.ts') && !e.name.endsWith('.spec.ts') ? [join(dir, e.name)] : [],
      );
    })(src);
    const initialising = files.filter((f) => {
      const text = readFileSync(f, 'utf8');
      return /@sentry\//.test(text) && /\.init\(/.test(text);
    });
    expect(initialising.map((f) => relative(src, f))).toEqual(['common/error-tracking/error-tracking.ts']);
    const text = readFileSync(initialising[0], 'utf8');
    expect(text).toMatch(/errorTrackingOptions\(/);
    expect(text).toMatch(/assertScrubbed\(options\);\s*target\.init\(options/);
  });
});
