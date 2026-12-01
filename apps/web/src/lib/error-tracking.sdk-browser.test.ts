// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://school.example.test/en/employees?q=Mona+Adel"}
import * as SentryBrowser from '@sentry/browser';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initErrorTracking } from './error-tracking';

/*
 * The real browser SDK — what `@sentry/nextjs` runs in the browser — initialised the way the web
 * app does (initErrorTracking), on a page whose address holds a search, with a transport that keeps
 * each envelope: what a browser would send to GlitchTip. Fake values.
 */

type Envelope = [Record<string, unknown>, [Record<string, unknown>, unknown][]];
type SentEvent = Record<string, unknown> & {
  user?: Record<string, unknown>;
  request?: { url?: string; headers?: Record<string, string> };
  exception?: { values?: { type?: string; value?: string }[] };
  sdk?: { settings?: { infer_ip?: string } };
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

async function capture(error: Error): Promise<SentEvent> {
  sent.length = 0;
  SentryBrowser.captureException(error);
  await SentryBrowser.flush(2000);
  const event = sent.flatMap(([, items]) => items.filter(([h]) => h.type === 'event').map(([, body]) => body as SentEvent))[0];
  if (!event) throw new Error('nothing was sent');
  return event;
}

describe('the real browser SDK sends nothing personal', () => {
  beforeAll(() => {
    initErrorTracking(
      SentryBrowser,
      { dsn: 'https://key@glitchtip.example.test/2', environment: 'testing', release: 'r1' },
      {
        transport,
        // The page's URL and user agent come from this integration: it stays.
        defaultIntegrations: false,
        integrations: [SentryBrowser.httpContextIntegration(), SentryBrowser.linkedErrorsIntegration()],
      },
    );
    SentryBrowser.setUser({ id: 'u-1', roles: ['system_admin'] });
  });

  afterAll(async () => {
    await SentryBrowser.close(2000);
  });

  it('asks GlitchTip never to infer the IP, and sends none', async () => {
    const event = await capture(new Error('boom'));
    expect(event.sdk?.settings?.infer_ip).toBe('never');
    expect(event.user).toEqual({ id: 'u-1', roles: ['system_admin'] });
    expect(event.user).not.toHaveProperty('ip_address');
  });

  it("no query values anywhere: the page's search is dropped", async () => {
    const event = await capture(new Error('boom'));
    // The SDK leaves the query out (dataCollection.urlQueryParams: false); the scrubber would keep only its keys.
    expect(event.request?.url).toMatch(/^https:\/\/school\.example\.test\/en\/employees(\?q=)?$/);
    expect(JSON.stringify(event)).not.toContain('Mona');
  });

  it('no cookie or authorization header', async () => {
    document.cookie = 'lang=en';
    const event = await capture(new Error('boom'));
    const headers = Object.keys(event.request?.headers ?? {}).map((h) => h.toLowerCase());
    expect(headers.filter((h) => h !== 'user-agent')).toEqual([]);
  });

  it("a Prisma error's value is cut to its first line", async () => {
    const event = await capture(new PrismaClientKnownRequestError('\nInvalid `prisma.x()` invocation:\n{ nationalId: "29001011234567" }'));
    expect(event.exception?.values?.[0]?.value).toBe('Invalid `prisma.x()` invocation:');
  });

  it('a CHECK violation\'s "Failing row contains (…)" does not survive', async () => {
    const event = await capture(new Error('violates check constraint "x" DETAIL: Failing row contains (Mona Adel, 29001011234567).'));
    expect(JSON.stringify(event)).not.toMatch(/Mona|29001011234567/);
  });
});
