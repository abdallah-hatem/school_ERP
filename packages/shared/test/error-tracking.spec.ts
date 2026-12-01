import { describe, expect, it } from 'vitest';
import {
  assertScrubbed,
  BROWSER_INTEGRATIONS,
  boundaryErrorFromConsole,
  browserIntegrations,
  NODE_INTEGRATIONS,
  nodeIntegrations,
  errorTestRoutesRefusal,
  errorTrackingOptions,
  maskPersonalText,
  scrubBreadcrumb,
  scrubEvent,
  type ScrubbableEvent,
} from '../src/error-tracking';

/*
 * The error-tracking scrubber (docs/ERROR_TRACKING.md → What is scrubbed): one test per rule, named
 * after it. Fake values only.
 */

const FAKE_NATIONAL_ID = '29001011234567';
const FAKE_EMAIL = 'someone@example.com';

function event(extra: Partial<ScrubbableEvent> = {}): ScrubbableEvent {
  return {
    exception: { values: [{ type: 'Error', value: 'boom', stacktrace: { frames: [{ filename: 'a.js', vars: { salary: 9000 } }] } }] },
    request: {
      url: 'https://api.example.test/hr/employees/7f3c?q=Ahmed&page=2',
      method: 'POST',
      data: { name: 'Ahmed', nationalId: FAKE_NATIONAL_ID },
      cookies: { auth_token: 'secret' },
      headers: { authorization: 'Bearer x', cookie: 'auth_token=secret', 'User-Agent': 'Mozilla/5.0', 'x-forwarded-for': '10.0.0.1' },
      query_string: 'q=Ahmed&page=2',
    },
    user: { id: 'u-1', email: FAKE_EMAIL, username: 'Ahmed', ip_address: '10.0.0.1', roles: ['system_admin'] },
    breadcrumbs: [
      { category: 'navigation', data: { from: '/en/employees?q=Ahmed', to: '/en/employees/1' } },
      { category: 'console', message: 'Saving "Ahmed Ali" for 29001011234567' },
      { category: 'ui.click', message: 'body > div.shell > button' },
    ],
    extra: { form: { name: 'Ahmed' } },
    ...extra,
  };
}

describe('scrubEvent — what leaves for GlitchTip', () => {
  it('drops request bodies', () => {
    expect(scrubEvent(event()).request).not.toHaveProperty('data');
  });

  it('drops cookies', () => {
    const out = scrubEvent(event()).request!;
    expect(out).not.toHaveProperty('cookies');
    expect(Object.keys(out.headers!).map((h) => h.toLowerCase())).not.toContain('cookie');
  });

  it('drops authorization and every header but user-agent', () => {
    expect(scrubEvent(event()).request!.headers).toEqual({ 'User-Agent': 'Mozilla/5.0' });
  });

  it('drops query-string values and keeps the keys', () => {
    const out = scrubEvent(event()).request!;
    expect(out.query_string).toBe('q=&page=');
    expect(out.url).toBe('https://api.example.test/hr/employees/7f3c?q=&page=');
    expect(scrubEvent(event({ request: { query_string: [['q', 'Ahmed']] } })).request!.query_string).toEqual([['q', '']]);
    expect(scrubEvent(event({ request: { query_string: { q: 'Ahmed' } } })).request!.query_string).toEqual({ q: '' });
  });

  it('replaces the raw URL with the route template when the route is tagged', () => {
    const out = scrubEvent(event({ tags: { route: '/hr/employees/:id' } }));
    expect(out.request!.url).toBe('https://api.example.test/hr/employees/:id');
  });

  it('drops local variables', () => {
    const frames = scrubEvent(event()).exception!.values![0]!.stacktrace!.frames!;
    expect(frames[0]).toEqual({ filename: 'a.js' });
  });

  it('drops extra data', () => {
    expect(scrubEvent(event())).not.toHaveProperty('extra');
  });

  it("drops breadcrumbs' data payloads", () => {
    for (const crumb of scrubEvent(event()).breadcrumbs!) expect(crumb).not.toHaveProperty('data');
  });

  it("keeps a breadcrumb's category, and its message only when it holds no field values", () => {
    const [nav, console, click] = scrubEvent(event()).breadcrumbs!;
    expect(nav).toEqual({ category: 'navigation' });
    expect(console).toEqual({ category: 'console' });
    expect(click).toEqual({ category: 'ui.click', message: 'body > div.shell > button' });
    expect(scrubBreadcrumb({ category: 'x', message: 'تم الحفظ' })).toEqual({ category: 'x' });
  });

  it('sets the user to { id, roles } only — no name, no email, no IP', () => {
    expect(scrubEvent(event()).user).toEqual({ id: 'u-1', roles: ['system_admin'] });
    expect(scrubEvent(event({ user: { ip_address: '{{auto}}' } }))).not.toHaveProperty('user');
  });

  it('masks a 14-digit national ID in error messages', () => {
    const out = scrubEvent(event({ exception: { values: [{ value: `Duplicate national ID ${FAKE_NATIONAL_ID}` }] } }));
    expect(out.exception!.values![0]!.value).toBe('Duplicate national ID [national-id]');
  });

  it('masks IBAN-looking strings in error messages', () => {
    expect(maskPersonalText('IBAN EG380019000500000000263180002 refused')).toBe('IBAN [iban] refused');
    expect(maskPersonalText('IBAN EG38 0019 0005 0000 0000 2631 8000 2 refused')).toBe('IBAN [iban] refused');
    // In any case when written as one run.
    expect(maskPersonalText('iban eg380019000500000000263180002 here')).toBe('iban [iban] here');
  });

  it('masks emails in error messages', () => {
    const out = scrubEvent(event({ message: `No account for ${FAKE_EMAIL}` }));
    expect(out.message).toBe('No account for [email]');
  });

  it('masks phone numbers in error messages', () => {
    expect(maskPersonalText('Call 01012345678 or +20 10 1234 5678 or 02-2345-6789')).toBe(
      'Call [phone] or [phone] or [phone]',
    );
  });

  it('leaves dates, uuids, ports and status codes alone', () => {
    const text = 'Month 2026-12-01, id 123e4567-e89b-12d3-a456-426614174000, port 5432, status 500, 10000 ms';
    expect(maskPersonalText(text)).toBe(text);
  });

  it('masks the row Postgres quotes in a CHECK violation ("Failing row contains (…)")', () => {
    const detail = `violates check constraint "x"\nDETAIL: Failing row contains (7f3c, Mona Adel, ${FAKE_NATIONAL_ID}).`;
    expect(maskPersonalText(detail)).toBe('violates check constraint "x"\nDETAIL: Failing row contains ([row])');
  });

  it('masks the value Postgres quotes in a unique violation ("Key (…)=(…)")', () => {
    expect(maskPersonalText('Key (name)=(Mona Adel) already exists.')).toBe('Key (name)=([value]) already exists.');
  });

  it("cuts a Prisma error's message to its first line", () => {
    const value = '\nInvalid `prisma.employee.create()` invocation:\n{ data: { name: "Mona Adel" } }';
    const out = scrubEvent(event({ exception: { values: [{ type: 'PrismaClientKnownRequestError', value }] } }));
    expect(out.exception!.values![0]!.value).toBe('Invalid `prisma.employee.create()` invocation:');
  });

  it('keeps only the runtime contexts and the response status', () => {
    const out = scrubEvent(
      event({
        contexts: {
          os: { name: 'Linux' },
          runtime: { name: 'node' },
          trace: { trace_id: 't' },
          nextjs: { request_path: '/en/employees?q=Mona+Adel', router_path: '/[locale]/employees' },
          response: { status_code: 500, headers: { 'set-cookie': 'x' } },
          cloud_resource: { 'host.id': 'h' },
        },
      }),
    );
    expect(out.contexts).toEqual({ os: { name: 'Linux' }, runtime: { name: 'node' }, trace: { trace_id: 't' }, response: { status_code: 500 } });
  });

  it('masks personal values in a URL path', () => {
    const out = scrubEvent(event({ request: { url: `https://x.test/employees/${FAKE_NATIONAL_ID}?q=Mona` } }));
    expect(out.request!.url).toBe('https://x.test/employees/[national-id]?q=');
  });

  it('drops console breadcrumb messages entirely', () => {
    expect(scrubBreadcrumb({ category: 'console', message: 'plain words' })).toEqual({ category: 'console' });
  });

  it('sets server_name to the environment, never the host name', () => {
    expect(scrubEvent(event({ environment: 'dev', server_name: 'my-laptop.local' })).server_name).toBe('dev');
  });

  it("masks the source lines around a frame (context lines) too", () => {
    const out = scrubEvent(
      event({
        exception: {
          values: [{ value: 'x', stacktrace: { frames: [{ context_line: `n = '${FAKE_NATIONAL_ID}'`, pre_context: [FAKE_EMAIL], post_context: ['ok'] }] } }],
        },
      }),
    );
    expect(out.exception!.values![0]!.stacktrace!.frames![0]).toEqual({ context_line: "n = '[national-id]'", pre_context: ['[email]'], post_context: ['ok'] });
  });

  it("keeps the error screen's reference code as it is (a digest is all digits)", () => {
    expect(scrubEvent(event({ tags: { reference: '2338785109' } })).tags).toEqual({ reference: '2338785109' });
  });

  it('masks tag values and log messages too', () => {
    const out = scrubEvent(event({ tags: { note: FAKE_EMAIL }, logentry: { message: `for ${FAKE_EMAIL}`, params: [FAKE_EMAIL] } }));
    expect(out.tags).toEqual({ note: '[email]' });
    expect(out.logentry).toEqual({ message: 'for [email]' });
  });

  it('does not change the event it was given (pure)', () => {
    const input = event();
    const copy = structuredClone(input);
    scrubEvent(input);
    expect(input).toEqual(copy);
  });
});

describe('errorTrackingOptions — the only way the SDKs are initialised', () => {
  const options = errorTrackingOptions({ dsn: 'https://k@glitchtip.example.test/1', environment: 'dev', release: 'abc123' });

  it('runs the scrubber on every event and breadcrumb, with no default PII', () => {
    expect(options.beforeSend).toBe(scrubEvent);
    expect(options.beforeBreadcrumb).toBe(scrubBreadcrumb);
    expect(options).not.toHaveProperty('sendDefaultPii'); // gone in SDK v11: dataCollection replaces it
    expect(options.dataCollection).toMatchObject({
      userInfo: false,
      cookies: false,
      httpHeaders: { allow: ['user-agent'] },
      httpBodies: [],
      urlQueryParams: false,
      stackFrameVariables: false,
      databaseQueryData: false,
    });
    expect(options.serverName).toBe('dev');
    expect(() => assertScrubbed(options)).not.toThrow();
  });

  it('keeps tracing off, pinned: sample rate 0 and no trace headers on any outgoing request', () => {
    expect(options.tracesSampleRate).toBe(0);
    expect(options.tracePropagationTargets).toEqual([]);
    expect(options.traceLifecycle).toBe('static');
    expect(options).not.toHaveProperty('tracesSampler');
  });

  it('opts in, never out: no default integration', () => {
    expect(options.defaultIntegrations).toBe(false);
    expect(() => assertScrubbed({ ...options, defaultIntegrations: undefined })).toThrow(/scrubber/);
    expect(() => assertScrubbed({ ...options, tracesSampleRate: undefined })).toThrow(/scrubber/);
    expect(() => assertScrubbed({ ...options, tracePropagationTargets: [/.*/] })).toThrow(/scrubber/);
  });

  it('adds back only the integrations that patch nothing', () => {
    expect([...NODE_INTEGRATIONS]).toEqual(['linkedErrorsIntegration', 'dedupeIntegration', 'nodeContextIntegration', 'contextLinesIntegration']);
    expect([...BROWSER_INTEGRATIONS]).toEqual(['globalHandlersIntegration', 'linkedErrorsIntegration', 'dedupeIntegration', 'httpContextIntegration']);
    const fake = (names: readonly string[]) => Object.fromEntries(names.map((n) => [n, () => n]));
    expect(nodeIntegrations(fake(NODE_INTEGRATIONS))).toEqual([...NODE_INTEGRATIONS]);
    expect(browserIntegrations(fake(BROWSER_INTEGRATIONS))).toEqual([...BROWSER_INTEGRATIONS]);
    expect(() => nodeIntegrations({})).toThrow(/no linkedErrorsIntegration/);
  });

  it('assertScrubbed refuses options without the scrubber', () => {
    expect(() => assertScrubbed({ ...options, beforeSend: (e: unknown) => e })).toThrow(/scrubber/);
    const collecting = (change: Record<string, unknown>) => ({ ...options, dataCollection: { ...options.dataCollection, ...change } });
    expect(() => assertScrubbed(collecting({ userInfo: true }))).toThrow(/scrubber/);
    expect(() => assertScrubbed(collecting({ cookies: true }))).toThrow(/scrubber/);
    expect(() => assertScrubbed(collecting({ urlQueryParams: true }))).toThrow(/scrubber/);
    expect(() => assertScrubbed(collecting({ httpHeaders: true }))).toThrow(/scrubber/);
    expect(() => assertScrubbed(collecting({ httpBodies: ['incomingRequest'] }))).toThrow(/scrubber/);
    expect(() => assertScrubbed({ ...options, dataCollection: undefined })).toThrow(/scrubber/);
  });
});

describe('errorTestRoutesRefusal — the debug routes never run on testing or prod', () => {
  it('refuses ERROR_TEST_ROUTES=1 on prod', () => {
    expect(errorTestRoutesRefusal('1', 'prod')).toMatch(/not on "prod"/);
  });

  it('refuses it on testing and when the environment is unset', () => {
    expect(errorTestRoutesRefusal('1', 'testing')).not.toBeNull();
    expect(errorTestRoutesRefusal('1', undefined)).not.toBeNull();
  });

  it('allows it on local and dev, and anything without the flag', () => {
    expect(errorTestRoutesRefusal('1', 'dev')).toBeNull();
    expect(errorTestRoutesRefusal('1', 'local')).toBeNull();
    expect(errorTestRoutesRefusal(undefined, 'prod')).toBeNull();
    expect(errorTestRoutesRefusal('0', 'prod')).toBeNull();
  });
});

describe("boundaryErrorFromConsole — the error boundaries' console line", () => {
  it('picks the error and its reference code from `[error-ref <code>]`', () => {
    const error = new Error('render crash');
    expect(boundaryErrorFromConsole(['[error-ref C-7F3A2C]', error])).toEqual({ error, reference: 'C-7F3A2C' });
  });

  it('skips an error with a digest: the server reported it already', () => {
    const error = Object.assign(new Error('server crash'), { digest: '2338785109' });
    expect(boundaryErrorFromConsole(['[error-ref 2338785109]', error])).toBeNull();
  });

  it('ignores every other console line', () => {
    expect(boundaryErrorFromConsole(['something else', new Error('x')])).toBeNull();
    expect(boundaryErrorFromConsole(['[error-ref C-1]', 'not an error'])).toBeNull();
    expect(boundaryErrorFromConsole(['[error-ref C-1] trailing', new Error('x')])).toBeNull();
    expect(boundaryErrorFromConsole([])).toBeNull();
  });
});
