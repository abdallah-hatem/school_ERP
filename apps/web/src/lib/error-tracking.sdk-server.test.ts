import * as Sentry from '@sentry/node';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { captureServerError, initErrorTracking, nodeInitExtras } from './error-tracking';

/*
 * The web server's real SDK (`@sentry/node`), initialised exactly as `src/instrumentation.ts` does
 * (opt-in), reporting the way `onRequestError` does (`captureServerError`), with only the transport
 * swapped for one that keeps each envelope: what would reach GlitchTip. Fake values.
 */

type Envelope = [Record<string, unknown>, [Record<string, unknown>, unknown][]];
type SentEvent = Record<string, unknown> & {
  user?: Record<string, unknown>;
  request?: { url?: string; headers?: Record<string, string> };
  exception?: { values?: { type?: string; value?: string }[] };
  contexts?: Record<string, unknown>;
  tags?: Record<string, string>;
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

const FAKE = { name: 'Mona Adel', nationalId: '29001011234567' };
const REQUEST = { path: '/en/employees?q=Mona+Adel', method: 'GET', headers: { cookie: 'auth_token=secret-token' } };
const CONTEXT = { routerKind: 'App Router', routePath: '/[locale]/employees', routeType: 'render' } as const;

/**
 * The event as text without the source lines around each frame: those are this file's own code
 * (its fake values included), which ContextLines reads from disk — not data from the request.
 */
function textOf(event: SentEvent): string {
  return JSON.stringify(event, (key, value: unknown) => (['pre_context', 'post_context', 'context_line'].includes(key) ? undefined : value));
}

async function capture(error: Error): Promise<SentEvent> {
  sent.length = 0;
  captureServerError(Sentry, error, REQUEST, CONTEXT);
  await Sentry.flush(2000);
  const event = sent.flatMap(([, items]) => items.filter(([h]) => h.type === 'event').map(([, body]) => body as SentEvent))[0];
  if (!event) throw new Error('nothing was sent');
  return event;
}

describe('the web server SDK (@sentry/node, opt-in) sends nothing personal', () => {
  beforeAll(() => {
    const extras = nodeInitExtras(Sentry as unknown as Record<string, unknown>);
    expect(
      initErrorTracking(Sentry, { dsn: 'https://key@glitchtip.example.test/2', environment: 'testing', release: 'r1' }, { ...extras, transport }),
    ).toBe(true);
  });

  afterAll(async () => {
    await Sentry.close(2000);
  });

  it('tags the route template and sends no path, query, cookie or request context', async () => {
    const event = await capture(new Error('boom'));
    expect(event.tags).toMatchObject({ route: '/[locale]/employees', route_type: 'render', method: 'GET' });
    const text = textOf(event);
    expect(text).not.toContain('Mona');
    expect(text).not.toContain('secret-token');
    expect(event.contexts ?? {}).not.toHaveProperty('nextjs');
    expect(event.user?.ip_address).toBeUndefined();
  });

  it("a Prisma error's value is cut to its first line", async () => {
    const event = await capture(
      new PrismaClientKnownRequestError(`\nInvalid \`prisma.employee.create()\` invocation:\n{ data: { nationalId: "${FAKE.nationalId}" } }`),
    );
    expect(event.exception?.values?.[0]?.value).toBe('Invalid `prisma.employee.create()` invocation:');
    expect(textOf(event)).not.toContain(FAKE.nationalId);
  });

  it('a CHECK violation\'s "Failing row contains (…)" does not survive', async () => {
    const event = await capture(new Error(`violates check constraint "x" DETAIL: Failing row contains (${FAKE.name}, ${FAKE.nationalId}).`));
    const text = textOf(event);
    expect(text).toContain('Failing row contains ([row])');
    expect(text).not.toContain(FAKE.nationalId);
  });

  it('server_name is the environment', async () => {
    expect((await capture(new Error('boom'))).server_name).toBe('testing');
  });

  it('patches nothing: no sentry-trace or baggage on an outgoing fetch (the web server calling the API)', async () => {
    const seen: Record<string, unknown>[] = [];
    const server = createServer((req, res) => {
      seen.push(req.headers);
      res.end('ok');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      await (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/x`)).text();
      expect(seen).toHaveLength(1);
      expect(seen[0]).not.toHaveProperty('sentry-trace');
      expect(seen[0]).not.toHaveProperty('baggage');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
