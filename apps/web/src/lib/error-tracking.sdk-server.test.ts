import * as Sentry from '@sentry/nextjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initErrorTracking } from './error-tracking';

/*
 * The real Next.js server SDK (`@sentry/nextjs`, its server entry), initialised the way the web
 * server does (initErrorTracking), with a transport that keeps each envelope: what
 * `captureRequestError` (our `onRequestError`) would send to GlitchTip. Fake values.
 */

type Envelope = [Record<string, unknown>, [Record<string, unknown>, unknown][]];
type SentEvent = Record<string, unknown> & {
  user?: Record<string, unknown>;
  request?: { url?: string; headers?: Record<string, string> };
  exception?: { values?: { type?: string; value?: string }[] };
  contexts?: Record<string, unknown>;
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

class PrismaClientKnownRequestError extends Error {
  override name = 'PrismaClientKnownRequestError';
}

const FAKE = { name: 'Mona Adel', nationalId: '29001011234567', ip: '10.1.2.3' };
const REQUEST = {
  path: '/en/employees?q=Mona+Adel',
  method: 'GET',
  headers: {
    cookie: 'auth_token=secret-token',
    authorization: 'Bearer secret-token',
    'user-agent': 'vitest-agent',
    'x-forwarded-for': FAKE.ip,
  },
};
const CONTEXT = { routerKind: 'App Router', routePath: '/[locale]/employees', routeType: 'render' } as const;

async function capture(error: Error): Promise<SentEvent> {
  sent.length = 0;
  Sentry.withScope((scope) => {
    scope.setTags({ route: CONTEXT.routePath });
    Sentry.captureRequestError(error, REQUEST, CONTEXT);
  });
  await Sentry.flush(2000);
  const event = sent.flatMap(([, items]) => items.filter(([h]) => h.type === 'event').map(([, body]) => body as SentEvent))[0];
  if (!event) throw new Error('nothing was sent');
  return event;
}

describe('the real Next.js server SDK sends nothing personal', () => {
  beforeAll(() => {
    initErrorTracking(
      Sentry,
      { dsn: 'https://key@glitchtip.example.test/2', environment: 'testing', release: 'r1' },
      {
        transport,
        // No OpenTelemetry or auto-instrumentation in a unit test; the request and context
        // integrations stay, since they are what would add request data.
        skipOpenTelemetrySetup: true,
        integrations: (defaults: { name: string }[]) =>
          defaults.filter((i) => ['InboundFilters', 'FunctionToString', 'LinkedErrors', 'RequestData', 'Context', 'Dedupe'].includes(i.name)),
      },
    );
  });

  afterAll(async () => {
    await Sentry.close(2000);
  });

  it('no query values anywhere, contexts included (no nextjs.request_path)', async () => {
    const event = await capture(new Error('boom'));
    const text = JSON.stringify(event);
    expect(text).not.toContain('Mona');
    expect(event.contexts ?? {}).not.toHaveProperty('nextjs');
  });

  it('no cookie, no authorization header, no IP address', async () => {
    const event = await capture(new Error('boom'));
    const text = JSON.stringify(event);
    expect(text).not.toContain('secret-token');
    expect(text).not.toContain(FAKE.ip);
    expect(event.user?.ip_address).toBeUndefined();
    expect(Object.keys(event.request?.headers ?? {}).map((h) => h.toLowerCase())).toEqual(
      Object.keys(event.request?.headers ?? {}).length ? ['user-agent'] : [],
    );
  });

  it("a Prisma error's value is cut to its first line", async () => {
    const event = await capture(
      new PrismaClientKnownRequestError(`\nInvalid \`prisma.employee.create()\` invocation:\n{ data: { nationalId: "${FAKE.nationalId}" } }`),
    );
    expect(event.exception?.values?.[0]?.value).toBe('Invalid `prisma.employee.create()` invocation:');
    expect(JSON.stringify(event)).not.toContain(FAKE.nationalId);
  });

  it('a CHECK violation\'s "Failing row contains (…)" does not survive', async () => {
    const event = await capture(new Error(`violates check constraint "x" DETAIL: Failing row contains (${FAKE.name}, ${FAKE.nationalId}).`));
    const text = JSON.stringify(event);
    expect(text).toContain('Failing row contains ([row])');
    expect(text).not.toContain(FAKE.nationalId);
    expect(text).not.toContain(FAKE.name);
  });

  it('server_name is the environment', async () => {
    expect((await capture(new Error('boom'))).server_name).toBe('testing');
  });
});
