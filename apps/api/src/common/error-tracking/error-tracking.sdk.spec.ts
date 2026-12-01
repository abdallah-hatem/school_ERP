import * as Sentry from '@sentry/node';
import { initErrorTracking, reportError, resetErrorTracking } from './error-tracking';

/*
 * The real `@sentry/node` SDK, initialised the way the API does (initErrorTracking), with a
 * transport that keeps each envelope instead of sending it: what would reach GlitchTip is checked
 * here, not what we hope the options do (docs/ERROR_TRACKING.md → What is scrubbed). Fake values.
 */

type Envelope = [Record<string, unknown>, [Record<string, unknown>, unknown][]];
type SentEvent = Record<string, unknown> & {
  user?: Record<string, unknown>;
  request?: { url?: string; headers?: Record<string, string>; query_string?: unknown; cookies?: unknown };
  exception?: { values?: { type?: string; value?: string }[] };
  contexts?: Record<string, unknown>;
  sdk?: { settings?: { infer_ip?: string } };
  server_name?: string;
};

const sent: Envelope[] = [];
const transport = () => ({
  send: (envelope: Envelope) => {
    sent.push(envelope);
    return Promise.resolve({});
  },
  flush: () => Promise.resolve(true),
});

/** A Prisma error the way Prisma names it, its message quoting the query and the refused row. */
class PrismaClientKnownRequestError extends Error {
  override name = 'PrismaClientKnownRequestError';
}

const FAKE = { name: 'Mona Adel', nationalId: '29001011234567', email: 'mona@example.com', ip: '10.1.2.3' };
const REQUEST = {
  url: `http://api.example.test/hr/employees/7f3c?q=${encodeURIComponent(FAKE.name)}`,
  method: 'POST',
  query_string: `q=${encodeURIComponent(FAKE.name)}`,
  headers: {
    cookie: 'auth_token=secret-token',
    authorization: 'Bearer secret-token',
    'user-agent': 'jest-agent',
    'x-forwarded-for': FAKE.ip,
  },
  cookies: { auth_token: 'secret-token' },
  data: { name: FAKE.name },
};

/**
 * The event as text without the source lines around each frame: those are this file's own code
 * (its fake values included), which ContextLines reads from disk — not data from the request.
 */
function textOf(event: SentEvent): string {
  return JSON.stringify(event, (key, value: unknown) => (['pre_context', 'post_context', 'context_line'].includes(key) ? undefined : value));
}

function events(): SentEvent[] {
  return sent.flatMap(([, items]) => items.filter(([header]) => header.type === 'event').map(([, body]) => body as SentEvent));
}

async function capture(error: Error): Promise<SentEvent> {
  sent.length = 0;
  Sentry.withIsolationScope((scope) => {
    scope.setSDKProcessingMetadata({ normalizedRequest: REQUEST, ipAddress: FAKE.ip });
    reportError(error, { tags: { route: '/hr/employees/:id', error_code: 'INTERNAL_ERROR' }, user: { id: 'u-1', roles: ['system_admin'] } });
  });
  await Sentry.flush(2000);
  const [event] = events();
  if (!event) throw new Error('nothing was sent');
  return event;
}

describe('the real @sentry/node SDK sends nothing personal', () => {
  beforeAll(() => {
    // Exactly as the API starts it (opt-in integrations), with only the transport swapped.
    initErrorTracking({ dsn: 'https://key@glitchtip.example.test/1', environment: 'testing', release: 'r1' }, undefined, { transport });
  });

  afterAll(async () => {
    await Sentry.close(2000);
    resetErrorTracking();
  });

  it('no IP address anywhere, and the user is { id, roles } only', async () => {
    const event = await capture(new Error('boom'));
    expect(event.user).toEqual({ id: 'u-1', roles: ['system_admin'] });
    expect(textOf(event)).not.toContain(FAKE.ip);
    expect(event.sdk?.settings?.infer_ip ?? 'never').toBe('never');
  });

  it('no query values anywhere, contexts included', async () => {
    const event = await capture(new Error('boom'));
    expect(textOf(event)).not.toContain('Mona');
    // No request instrumentation: no request data at all, or (were it added) the route template only.
    if (event.request?.url) expect(event.request.url).toBe('http://api.example.test/hr/employees/:id');
    expect(Object.keys(event.contexts ?? {}).every((c) => ['os', 'runtime', 'browser', 'device', 'culture', 'app', 'trace', 'response'].includes(c))).toBe(true);
  });

  it('no cookie, no authorization header, no body', async () => {
    const event = await capture(new Error('boom'));
    expect(Object.keys(event.request?.headers ?? {}).filter((h) => h.toLowerCase() !== 'user-agent')).toEqual([]);
    expect(event.request ?? {}).not.toHaveProperty('cookies');
    expect(event.request ?? {}).not.toHaveProperty('data');
    expect(textOf(event)).not.toContain('secret-token');
  });

  it("a Prisma error's value is cut to its first line", async () => {
    const event = await capture(
      new PrismaClientKnownRequestError(
        `\nInvalid \`prisma.employee.create()\` invocation:\n{ data: { name: "${FAKE.name}", nationalId: "${FAKE.nationalId}" } }`,
      ),
    );
    expect(event.exception?.values?.[0]).toMatchObject({
      type: 'PrismaClientKnownRequestError',
      value: 'Invalid `prisma.employee.create()` invocation:',
    });
    expect(textOf(event)).not.toContain(FAKE.nationalId);
  });

  it('a CHECK violation\'s "Failing row contains (…)" does not survive', async () => {
    const event = await capture(
      new Error(`new row for relation "employees" violates check constraint "x" DETAIL: Failing row contains (7f3c, ${FAKE.name}, ${FAKE.nationalId}, ${FAKE.email}).`),
    );
    const text = textOf(event);
    expect(text).toContain('Failing row contains ([row])');
    for (const value of [FAKE.name, FAKE.nationalId, FAKE.email]) expect(text).not.toContain(value);
  });

  it('server_name is the environment, never the host name', async () => {
    const event = await capture(new Error('boom'));
    expect(event.server_name).toBe('testing');
  });
});
