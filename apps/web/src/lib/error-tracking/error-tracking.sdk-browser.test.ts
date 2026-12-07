// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://school.example.test/en/employees?q=Mona+Adel"}
import * as SentryBrowser from '@sentry/browser';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { browserInitExtras, initErrorTracking, signedInUserProcessor, type TrackedUser } from './error-tracking';

/*
 * The real browser SDK (`@sentry/browser`), initialised exactly as the web app does
 * (initErrorTracking + browserInitExtras), on a page whose address holds a search, with a transport that keeps
 * each envelope: what a browser would send to GlitchTip. Fake values.
 */

type Envelope = [Record<string, unknown>, [Record<string, unknown>, unknown][]];
type SentEvent = Record<string, unknown> & {
  user?: Record<string, unknown>;
  request?: { url?: string; headers?: Record<string, string> };
  exception?: { values?: { type?: string; value?: string }[] };
  sdk?: { settings?: { infer_ip?: string } };
  tags?: Record<string, string>;
};

const sent: Envelope[] = [];
const transport = () => ({
  send: (envelope: Envelope) => {
    sent.push(envelope);
    return Promise.resolve({});
  },
  flush: () => Promise.resolve(true),
});

/** Who the web server says is signed in (`/api/error-tracking/user`); null after sign-out. */
let signedIn: TrackedUser | null = { id: 'u-1', roles: ['system_admin', 'hr_manager'] };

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
      // Exactly as the app starts it (opt-in integrations), with only the transport swapped.
      { ...browserInitExtras(SentryBrowser as unknown as Record<string, unknown>), transport },
    );
    // Who is signed in comes from the web server for each event, as in the app (a stand-in here).
    SentryBrowser.addEventProcessor(signedInUserProcessor(() => Promise.resolve(signedIn)) as Parameters<typeof SentryBrowser.addEventProcessor>[0]);
  });

  afterAll(async () => {
    await SentryBrowser.close(2000);
  });

  it('asks GlitchTip never to infer the IP, and sends none', async () => {
    const event = await capture(new Error('boom'));
    expect(event.sdk?.settings?.infer_ip).toBe('never');
    expect(event.user).not.toHaveProperty('ip_address');
  });

  it('says which user hit it: user { id } and the roles tag, no other user field', async () => {
    signedIn = { id: 'u-1', roles: ['system_admin', 'hr_manager'] };
    const event = await capture(new Error('boom'));
    expect(event.user).toEqual({ id: 'u-1' });
    expect(event.tags?.user_roles).toBe('system_admin,hr_manager');
  });

  it('after sign-out an event carries no user at all', async () => {
    signedIn = null;
    const event = await capture(new Error('boom'));
    expect(event).not.toHaveProperty('user');
    expect(event.tags ?? {}).not.toHaveProperty('user_roles');
    signedIn = { id: 'u-1', roles: ['system_admin', 'hr_manager'] };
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
